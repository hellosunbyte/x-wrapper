import assert from 'node:assert/strict';
import { test } from 'node:test';
import { embeddedResponses, parseTimeline } from '../src/parse.js';
import { bottomCursor, embedded, entry, timeline, tweet } from './helpers.js';

test('parses a post with expanded links, media and decoded text', () => {
  const { posts, hasMore } = parseTimeline(timeline([entry(tweet('1', {
    text: '🚀 a &amp; b https://t.co/x https://t.co/m', // The emoji checks that positions count code points.
    extra: {
      url_entities: [{ url: 'https://t.co/x', expanded_url: 'https://example.com/$&' }],
      media_entities2: [{ type: 'photo', indices: [27, 41], media_url_https: 'https://pbs.twimg.com/1.jpg', ext_alt_text: 'A rocket' }],
      reply_to_results: { rest_id: '0' },
    },
  })), bottomCursor]));
  assert.equal(hasMore, true);
  assert.deepEqual(posts, [{
    id: '1', url: 'https://x.com/alice/status/1', author: { handle: 'alice', name: 'Alice' },
    text: '🚀 a & b https://example.com/$&', createdAt: '2026-12-01T10:00:00.000Z', conversationId: '1', inReplyToId: '0',
    counts: { likes: 3, reposts: 2, replies: 1, quotes: 0 },
    links: ['https://example.com/$&'], media: [{ type: 'photo', url: 'https://pbs.twimg.com/1.jpg', altText: 'A rocket' }],
  }]);
});

test('prefers full long-form text and unwraps limited-visibility posts', () => {
  const long = tweet('2', { extra: { note_tweet: { note_tweet_results: { result: { text: 'the whole long post' } } } } });
  const { posts } = parseTimeline(timeline([entry({ __typename: 'TweetWithVisibilityResults', tweet: long })]));
  assert.equal(posts[0]?.text, 'the whole long post');
});

test('includes quoted posts', () => {
  const { posts } = parseTimeline(timeline([
    entry(tweet('3', { extra: { quoted_tweet_results: { result: tweet('30', { handle: 'bob' }) } } })),
  ]));
  assert.equal(posts[0]?.quoted?.author.handle, 'bob');
});

test('reads conversation modules', () => {
  const { posts } = parseTimeline(timeline([{ content: { items: [{ item: { itemContent: { tweet_results: { result: tweet('5') } } } }] } }]));
  assert.equal(posts[0]?.id, '5');
});

test('reads responses embedded in a page without running them', () => {
  const body = timeline([entry(tweet('8', { text: 'a "quoted" \\x3C </script> \u2028 line' }))]);
  assert.deepEqual(embeddedResponses(`<html>${embedded('BookmarkTimeline', body)}</html>`), [{ operation: 'BookmarkTimeline', body }]);
  assert.deepEqual(embeddedResponses('<html></html>'), []);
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
