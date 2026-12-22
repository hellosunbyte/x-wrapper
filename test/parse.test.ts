import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTimeline } from '../src/parse.js';
import { bottomCursor, entry, timeline, tweet } from './helpers.js';

test('parses a post with expanded links, media and decoded text', () => {
  const { posts, hasMore } = parseTimeline(timeline([entry(tweet('1', {
    text: 'a &amp; b https://t.co/x https://t.co/m',
    legacy: {
      entities: { urls: [{ url: 'https://t.co/x', expanded_url: 'https://example.com/$&' }] },
      extended_entities: { media: [{ type: 'photo', url: 'https://t.co/m', media_url_https: 'https://pbs.twimg.com/1.jpg' }] },
    },
  })), bottomCursor]));
  assert.equal(hasMore, true);
  assert.deepEqual(posts, [{
    id: '1', url: 'https://x.com/alice/status/1', author: { handle: 'alice', name: 'Alice' },
    text: 'a & b https://example.com/$&', createdAt: '2026-12-01T10:00:00.000Z', conversationId: '1',
    counts: { likes: 3, reposts: 2, replies: 1, quotes: 0 },
    links: ['https://example.com/$&'], media: [{ type: 'photo', url: 'https://pbs.twimg.com/1.jpg' }],
  }]);
});

test('prefers full long-form text and unwraps limited-visibility posts', () => {
  const long = tweet('2', { extra: { note_tweet: { note_tweet_results: { result: { text: 'the whole long post' } } } } });
  const { posts } = parseTimeline(timeline([entry({ __typename: 'TweetWithVisibilityResults', tweet: long })]));
  assert.equal(posts[0]?.text, 'the whole long post');
});

test('includes quoted and reposted posts', () => {
  const { posts } = parseTimeline(timeline([
    entry(tweet('3', { extra: { quoted_status_result: { result: tweet('30', { handle: 'bob' }) } } })),
    entry(tweet('4', { legacy: { retweeted_status_result: { result: tweet('40', { handle: 'carol' }) } } })),
  ]));
  assert.equal(posts[0]?.quoted?.author.handle, 'bob');
  assert.equal(posts[1]?.repostOf?.id, '40');
});

test('reads conversation modules and the older user layout', () => {
  const old = { ...tweet('5'), core: { user_results: { result: { legacy: { screen_name: 'dave', name: 'Dave' } } } } };
  const { posts } = parseTimeline(timeline([{ content: { items: [{ item: { itemContent: { tweet_results: { result: old } } } }] } }]));
  assert.equal(posts[0]?.author.handle, 'dave');
});

test('skips ads and deleted posts', () => {
  const { posts } = parseTimeline(timeline([
    entry(tweet('6'), { promotedMetadata: {} }), entry({ __typename: 'TweetTombstone' }), entry(tweet('7')),
  ]));
  assert.deepEqual(posts.map(post => post.id), ['7']);
});

test('treats a page holding only cursors as the end', () => {
  assert.deepEqual(parseTimeline(timeline([bottomCursor])), { posts: [], hasMore: false });
});

test('reports changed formats and X errors instead of returning nothing', () => {
  assert.throws(() => parseTimeline({ data: {} }), { code: 'RESPONSE_CHANGED' });
  assert.throws(() => parseTimeline({ errors: [{ message: 'Over capacity' }] }), /Over capacity/);
  assert.throws(() => parseTimeline(timeline([entry({ __typename: 'Tweet', renamed: true })])), { code: 'RESPONSE_CHANGED' });
});
