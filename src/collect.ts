import type { BrowserContext, Response } from 'playwright';
import { WrapperError } from './errors.js';
import { embeddedResponses, parseTimeline, type TimelinePage } from './parse.js';
import type { Post, PostList } from './types.js';

export type TimelineRequest = {
  url: string;
  /** Name of the web app's own GraphQL operation that carries this timeline. */
  operation: string;
  limit: number;
  keep?: (post: Post) => boolean;
};

export type Timing = { firstPageMs: number; nextPageMs: number; scrollPauseMs: number };

const DEFAULT_TIMING: Timing = { firstPageMs: 30_000, nextPageMs: 8_000, scrollPauseMs: 1_500 };
const MAX_IDLE_SCROLLS = 3;

function operationName(url: string): string | undefined {
  const { hostname, pathname } = new URL(url);
  if (!/(^|\.)(x|twitter)\.com$/.test(hostname)) return undefined;
  return /\/graphql\/[^/]+\/([^/]+)$/.exec(pathname)?.[1];
}

async function readPage(response: Response): Promise<TimelinePage> {
  const status = response.status();
  if (status === 429) throw new WrapperError('RATE_LIMITED', 'response', 'X rate limit reached; wait before trying again');
  if (status === 401 || status === 403) throw new WrapperError('ACCESS_BLOCKED', 'response', `X refused the request (HTTP ${status})`);
  if (status < 200 || status >= 300) throw new WrapperError('NAVIGATION_FAILED', 'response', `X returned HTTP ${status}`);
  let body: unknown;
  try { body = await response.json(); } catch (cause) {
    throw new WrapperError('RESPONSE_CHANGED', 'response', 'X returned a timeline that is not JSON', { cause });
  }
  return parseTimeline(body);
}

/**
 * Opens a page of the X web app and reads the timeline embedded in it, then the timeline responses
 * the app itself requests while scrolling. It never builds or replays requests to X's private endpoints.
 */
export async function collectTimeline(context: BrowserContext, request: TimelineRequest, timing: Timing = DEFAULT_TIMING): Promise<PostList> {
  const page = await context.newPage();
  const queue: (() => Promise<TimelinePage>)[] = [];
  const operations = new Set<string>();
  let wake: (() => void) | undefined;
  page.on('response', response => {
    const operation = operationName(response.url());
    if (!operation || response.request().method() === 'OPTIONS') return;
    operations.add(operation);
    if (operation !== request.operation) return;
    queue.push(() => readPage(response));
    wake?.();
  });
  const next = async (timeoutMs: number): Promise<(() => Promise<TimelinePage>) | undefined> => {
    if (queue.length === 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>(resolve => { wake = resolve; timer = setTimeout(resolve, timeoutMs); });
      wake = undefined;
      clearTimeout(timer);
    }
    return queue.shift();
  };
  const scroll = async () => {
    await page.waitForTimeout(timing.scrollPauseMs);
    // Already at the bottom, scrolling down again would do nothing, so a retry must first move up.
    await page.evaluate(() => window.scrollBy(0, -window.innerHeight));
    await page.waitForTimeout(100);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  };

  try {
    let status: number | undefined;
    let html = '';
    try {
      const document = await page.goto(request.url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      status = document?.status();
      if (document?.ok()) html = await document.text();
    } catch (cause) {
      throw new WrapperError('NAVIGATION_FAILED', 'navigate', 'Could not open the X page', { cause });
    }
    if (status === 429) throw new WrapperError('RATE_LIMITED', 'navigate', 'X rate limit reached; wait before trying again');
    if (status === 401 || status === 403) throw new WrapperError('ACCESS_BLOCKED', 'navigate', `X refused to open the page (HTTP ${status})`);

    for (const { operation, body } of embeddedResponses(html)) {
      operations.add(operation);
      if (operation === request.operation) queue.unshift(async () => parseTimeline(body));
    }

    const posts = new Map<string, Post>();
    let pages = 0;
    let idle = 0;
    while (true) {
      const read = await next(pages === 0 ? timing.firstPageMs : timing.nextPageMs);
      if (!read) {
        if (pages === 0) {
          if (/\/(login|i\/flow\/login)/.test(new URL(page.url()).pathname)) {
            throw new WrapperError('NOT_LOGGED_IN', 'navigate', 'X asked for a login; run the login command again');
          }
          throw new WrapperError('CONTENT_TIMEOUT', 'readiness',
            `X did not send ${request.operation} for this page; it sent: ${[...operations].join(', ') || 'nothing'}`);
        }
        idle += 1;
        if (idle >= MAX_IDLE_SCROLLS) return { posts: [...posts.values()], stopReason: 'idle' };
        await scroll();
        continue;
      }

      let result: TimelinePage;
      try { result = await read(); } catch (error) {
        // Keep what was already collected; the caller sees why it stopped.
        if (error instanceof WrapperError && error.code === 'RATE_LIMITED' && posts.size > 0) {
          return { posts: [...posts.values()], stopReason: 'rate-limited' };
        }
        throw error;
      }
      pages += 1;
      idle = 0;
      for (const post of result.posts) {
        if (request.keep && !request.keep(post)) continue;
        if (!posts.has(post.id)) posts.set(post.id, post);
        if (posts.size >= request.limit) return { posts: [...posts.values()], stopReason: 'limit' };
      }
      if (!result.hasMore) return { posts: [...posts.values()], stopReason: 'end' };
      await scroll();
    }
  } finally {
    await page.close().catch(() => {});
  }
}
