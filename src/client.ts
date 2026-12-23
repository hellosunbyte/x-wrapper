import type { BrowserContext } from 'playwright';
import { collectTimeline, type TimelineRequest } from './collect.js';
import { WrapperError } from './errors.js';
import { isLoggedIn, openContext, type SessionOptions } from './session.js';
import type { PostList } from './types.js';

export type ListOptions = { limit?: number };

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 5_000;

const invalid = (message: string) => new WrapperError('INVALID_OPTIONS', 'configuration', message);

function parseLimit(limit = DEFAULT_LIMIT): number {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw invalid(`limit must be an integer between 1 and ${MAX_LIMIT}`);
  return limit;
}

export function bookmarksRequest(options: ListOptions = {}): TimelineRequest {
  return { url: 'https://x.com/i/bookmarks', operation: 'BookmarkTimeline', limit: parseLimit(options.limit) };
}

export function userRequest(handle: string, options: ListOptions = {}): TimelineRequest {
  const name = handle.replace(/^@/, '');
  if (!/^\w{1,15}$/.test(name)) throw invalid('handle must be an X username, such as @nasa');
  return {
    url: `https://x.com/${name}`, operation: 'UserOriginalsTimeline', limit: parseLimit(options.limit),
    keep: post => post.author.handle.toLowerCase() === name.toLowerCase(),
  };
}

export function searchRequest(query: string, options: ListOptions & { sort?: 'latest' | 'top' } = {}): TimelineRequest {
  if (!query.trim()) throw invalid('search query must not be empty');
  const params = new URLSearchParams({ q: query, src: 'typed_query', ...(options.sort === 'top' ? {} : { f: 'live' }) });
  return { url: `https://x.com/search?${params}`, operation: 'SearchByRawQuery', limit: parseLimit(options.limit) };
}

export function threadRequest(idOrUrl: string, options: ListOptions = {}): TimelineRequest {
  const id = /^\d{1,20}$/.exec(idOrUrl)?.[0]
    ?? /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/\w+\/status\/(\d{1,20})(?:[/?#]|$)/.exec(idOrUrl)?.[1];
  if (!id) throw invalid('post must be an ID or an x.com post URL');
  return { url: `https://x.com/i/status/${id}`, operation: 'TweetDetail', limit: parseLimit(options.limit) };
}

/** Read-only client for X, driven by the user's own logged-in browser profile. */
export class XClient {
  private constructor(private readonly context: BrowserContext) {}

  static async open(options: SessionOptions = {}): Promise<XClient> {
    const context = await openContext(options);
    if (!await isLoggedIn(context)) {
      await context.close();
      throw new WrapperError('NOT_LOGGED_IN', 'session', 'Not logged in to X; run the login command first');
    }
    return new XClient(context);
  }

  bookmarks = async (options?: ListOptions): Promise<PostList> => collectTimeline(this.context, bookmarksRequest(options));

  userPosts = async (handle: string, options?: ListOptions): Promise<PostList> => collectTimeline(this.context, userRequest(handle, options));

  search = async (query: string, options?: ListOptions & { sort?: 'latest' | 'top' }): Promise<PostList> =>
    collectTimeline(this.context, searchRequest(query, options));

  /** The post, the posts it replies to, and its replies. */
  thread = async (idOrUrl: string, options?: ListOptions): Promise<PostList> => collectTimeline(this.context, threadRequest(idOrUrl, options));

  async close(): Promise<void> {
    await this.context.close();
  }
}
