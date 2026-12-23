import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { bookmarksRequest, searchRequest, threadRequest, userRequest } from '../src/client.js';
import { collectTimeline, type TimelineRequest } from '../src/collect.js';
import { bottomCursor, embedded, entry, timeline, tweet } from './helpers.js';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); });

const timing = { firstPageMs: 1_500, nextPageMs: 300, scrollPauseMs: 20 };

/**
 * Stand-in for the web app: requests a timeline page on load and on reaching the bottom. Fully offline.
 * With `first`, that page is embedded in the HTML instead of requested on load.
 */
async function collect(pages: { status?: number; body: object }[], request: TimelineRequest, missedScrolls = 0, first?: object) {
  const context = await browser.newContext();
  let index = 0;
  await context.route('**/*', async route => {
    if (!route.request().url().includes('/graphql/')) {
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><body style="height:5000px">${first ? embedded(request.operation, first) : ''}<script>
        const load = () => fetch('/i/api/graphql/queryId/${request.operation}?variables=1');
        let missed = ${missedScrolls};
        ${first ? '' : 'load();'} addEventListener('scroll', () => {
          if (innerHeight + scrollY < document.documentElement.scrollHeight - 5 || missed-- > 0) return;
          document.body.style.height = document.body.offsetHeight + 2000 + 'px'; load();
        });
      </script>` });
    }
    const next = pages[index++];
    return next ? route.fulfill({ status: next.status ?? 200, json: next.body }) : route.abort();
  });
  try { return await collectTimeline(context, request, timing); } finally { await context.close(); }
}

const page = (...ids: string[]) => ({ body: timeline([...ids.map(id => entry(tweet(id))), bottomCursor]) });

test('scrolls through pages, removes duplicates and stops at the end', async () => {
  const result = await collect([page('1', '2'), page('2', '3'), page()], bookmarksRequest());
  assert.deepEqual(result.posts.map(post => post.id), ['1', '2', '3']);
  assert.equal(result.stopReason, 'end');
});

test('reads the first page from the HTML, then scrolls for more', async () => {
  const result = await collect([page('2', '3'), page()], bookmarksRequest(), 0, page('1', '2').body);
  assert.deepEqual([result.posts.map(post => post.id), result.stopReason], [['1', '2', '3'], 'end']);
});

test('returns an empty list when there are no bookmarks', async () => {
  assert.deepEqual(await collect([], bookmarksRequest(), 0, timeline([])), { posts: [], stopReason: 'end' });
});

test('reports an error X embeds in the page', async () => {
  await assert.rejects(collect([], searchRequest('moon'), 0, { data: {}, errors: [{ message: 'ProductDisabled' }] }), /ProductDisabled/);
});

test('recovers when the page misses a scroll', async () => {
  const result = await collect([page('1'), page('2'), page()], bookmarksRequest(), 1);
  assert.deepEqual([result.posts.length, result.stopReason], [2, 'end']);
});

test('stops at the limit', async () => {
  const result = await collect([page('1', '2', '3')], bookmarksRequest({ limit: 2 }));
  assert.deepEqual([result.posts.length, result.stopReason], [2, 'limit']);
});

test('reports idle when scrolling loads nothing more', async () => {
  const result = await collect([page('1')], bookmarksRequest());
  assert.deepEqual([result.posts.length, result.stopReason], [1, 'idle']);
});

test('keeps collected posts when rate limited later, and fails when limited at once', async () => {
  const limited = { status: 429, body: {} };
  const result = await collect([page('1'), limited], bookmarksRequest());
  assert.deepEqual([result.posts.length, result.stopReason], [1, 'rate-limited']);
  await assert.rejects(collect([limited], bookmarksRequest()), { code: 'RATE_LIMITED' });
});

test('keeps only the requested account in user timelines', async () => {
  const body = timeline([entry(tweet('1', { handle: 'Alice' })), entry(tweet('2', { handle: 'bob' }))]);
  const result = await collect([{ body }], userRequest('@alice'));
  assert.deepEqual(result.posts.map(post => post.id), ['1']);
});

test('fails clearly when no timeline loads', async () => {
  await assert.rejects(collect([], bookmarksRequest()), { code: 'CONTENT_TIMEOUT', message: /did not send BookmarkTimeline/ });
});

test('reports a refused page at once', async () => {
  const context = await browser.newContext();
  await context.route('**/*', route => route.fulfill({ status: 403, body: '' }));
  try {
    await assert.rejects(collectTimeline(context, bookmarksRequest(), timing), { code: 'ACCESS_BLOCKED' });
  } finally { await context.close(); }
});

test('validates input', () => {
  assert.throws(() => userRequest('../settings'), { code: 'INVALID_OPTIONS' });
  assert.throws(() => bookmarksRequest({ limit: 0 }), { code: 'INVALID_OPTIONS' });
  assert.throws(() => searchRequest('  '), { code: 'INVALID_OPTIONS' });
  assert.throws(() => threadRequest('https://evil.example/a/status/1'), { code: 'INVALID_OPTIONS' });
  assert.equal(threadRequest('https://x.com/nasa/status/123?s=20').url, 'https://x.com/i/status/123');
  assert.match(searchRequest('from:nasa moon').url, /q=from%3Anasa\+moon.*f=live/);
});
