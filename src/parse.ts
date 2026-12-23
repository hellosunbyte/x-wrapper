import { WrapperError } from './errors.js';
import type { Media, Post } from './types.js';

type Json = Record<string, unknown>;

export type TimelinePage = { posts: Post[]; hasMore: boolean };

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const string = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);
const count = (value: unknown): number => (typeof value === 'number' ? value : 0);

/** Reads a nested value from untrusted JSON; undefined when any step is missing. */
function at(value: unknown, ...path: string[]): unknown {
  for (const key of path) {
    if (!isObject(value)) return undefined;
    value = value[key];
  }
  return value;
}

/** Each operation nests its timeline under a different key, so look for the instruction list itself. */
function findInstructions(value: unknown, depth = 0): Json[] | undefined {
  if (!isObject(value) || depth > 8) return undefined;
  if (Array.isArray(value.instructions)) return value.instructions.filter(isObject);
  for (const child of Object.values(value)) {
    const found = findInstructions(child, depth + 1);
    if (found) return found;
  }
  return undefined;
}

const decodeEntities = (text: string): string =>
  text.replace(/&(lt|gt|amp);/g, (_, name: string) => ({ lt: '<', gt: '>', amp: '&' })[name] ?? '');

function parseMedia(value: unknown): Media | undefined {
  const type = at(value, 'type');
  const altText = string(at(value, 'ext_alt_text'));
  const alt = altText ? { altText } : {};
  if (type === 'photo') {
    const url = string(at(value, 'media_url_https'));
    return url ? { type, url, ...alt } : undefined;
  }
  if (type !== 'video' && type !== 'animated_gif') return undefined;
  const best = array(at(value, 'video_info', 'variants'))
    .filter(variant => at(variant, 'content_type') === 'video/mp4')
    .sort((a, b) => count(at(b, 'bitrate')) - count(at(a, 'bitrate')))[0];
  const url = string(at(best, 'url'));
  return url ? { type, url, ...alt } : undefined;
}

function parsePost(result: unknown, depth = 0): Post | undefined {
  // Posts with limited visibility wrap the real post one level down.
  const tweet = at(result, '__typename') === 'TweetWithVisibilityResults' ? at(result, 'tweet') : result;
  const user = at(tweet, 'core', 'user_results', 'result', 'core');
  const handle = string(at(user, 'screen_name'));
  const id = string(at(tweet, 'rest_id'));
  const created = new Date(count(at(tweet, 'details', 'created_at_ms')) || NaN);
  const fullText = at(tweet, 'details', 'full_text');
  const note = at(tweet, 'note_tweet', 'note_tweet_results', 'result');
  if (!id || !handle || typeof fullText !== 'string' || Number.isNaN(created.getTime())) return undefined;

  let text = string(at(note, 'text')) ?? fullText;
  const links: string[] = [];
  for (const link of [...array(at(note, 'entity_set', 'urls')), ...array(at(tweet, 'url_entities'))]) {
    const short = string(at(link, 'url'));
    const expanded = string(at(link, 'expanded_url'));
    if (!short || !expanded) continue;
    text = text.replaceAll(short, () => expanded);
    if (!links.includes(expanded)) links.push(expanded);
  }
  const mediaItems = array(at(tweet, 'media_entities2'));
  for (const item of mediaItems) {
    // Media links are only located by position, counted in code points.
    const [start, end] = array(at(item, 'indices'));
    if (typeof start !== 'number' || typeof end !== 'number') continue;
    const short = [...fullText].slice(start, end).join('');
    if (/^https:\/\/t\.co\/\w+$/.test(short)) text = text.replaceAll(short, '');
  }

  const conversationId = string(at(tweet, 'legacy', 'conversation_id_str'));
  const inReplyToId = string(at(tweet, 'reply_to_results', 'rest_id'));
  const quoted = depth < 2 ? parsePost(at(tweet, 'quoted_tweet_results', 'result'), depth + 1) : undefined;
  return {
    id,
    url: `https://x.com/${handle}/status/${id}`,
    author: { handle, name: string(at(user, 'name')) ?? handle },
    text: decodeEntities(text).trim(),
    createdAt: created.toISOString(),
    ...(conversationId ? { conversationId } : {}),
    ...(inReplyToId ? { inReplyToId } : {}),
    counts: {
      likes: count(at(tweet, 'counts', 'favorite_count')),
      reposts: count(at(tweet, 'counts', 'retweet_count')),
      replies: count(at(tweet, 'counts', 'reply_count')),
      quotes: count(at(tweet, 'counts', 'quote_count')),
    },
    links,
    media: mediaItems.map(parseMedia).filter(item => item !== undefined),
    ...(quoted ? { quoted } : {}),
  };
}

/**
 * Reads the responses X embeds in a page's HTML, by operation name. The first page of a timeline
 * arrives this way. They are JSON inside script string literals, which are decoded and never run.
 */
export function embeddedResponses(html: string): { operation: string; body: unknown }[] {
  const literal = String.raw`"(?:[^"\\]+|\\.)*"`;
  const names = new Map<string, string>();
  for (const [, id, name] of html.matchAll(new RegExp(`\\{kind:0,requestId:(\\d+),key:${literal},name:"(\\w+)"`, 'g'))) names.set(id!, name!);
  const responses: { operation: string; body: unknown }[] = [];
  for (const [, id, value] of html.matchAll(new RegExp(`\\{kind:1,requestId:(\\d+),key:${literal},result:\\$R\\[\\d+\\]=\\{kind:0,value:(${literal})`, 'g'))) {
    const operation = names.get(id!);
    if (!operation) continue;
    // JavaScript allows \x3C where JSON needs \u003C. Other escapes are matched whole so they stay as they are.
    const json = value!.replace(/\\(?:x([0-9a-f]{2})|.)/gi, (escape, hex?: string) => (hex ? `\\u00${hex}` : escape));
    try { responses.push({ operation, body: JSON.parse(JSON.parse(json) as string) }); } catch (cause) {
      throw new WrapperError('RESPONSE_CHANGED', 'parse', `X embedded ${operation} in a format this wrapper does not recognise`, { cause });
    }
  }
  return responses;
}

/** Parses one timeline response from X's web app into posts, skipping ads and deleted posts. */
export function parseTimeline(body: unknown): TimelinePage {
  const instructions = findInstructions(at(body, 'data'));
  if (!instructions) {
    const reason = string(at(array(at(body, 'errors'))[0], 'message'));
    throw new WrapperError('RESPONSE_CHANGED', 'parse',
      reason ? `X returned an error: ${reason}` : 'X returned a timeline response this wrapper does not recognise');
  }

  const posts: Post[] = [];
  let seen = 0;
  let hasMore = false;
  let terminated = false;
  const addItem = (item: unknown) => {
    const type = at(item, 'cursor_type');
    if (type === 'Bottom' || type === 'ShowMoreThreads') hasMore = true;
    const result = at(item, 'tweet_results', 'result');
    if (!result || at(item, 'promotedMetadata') || at(result, '__typename') === 'TweetTombstone') return;
    seen += 1;
    const post = parsePost(result);
    if (post) posts.push(post);
  };
  const addEntry = (entry: unknown) => {
    const content = at(entry, 'content');
    addItem(content);
    addItem(at(content, 'itemContent'));
    for (const child of array(at(content, 'items'))) addItem(at(child, 'item', 'itemContent'));
  };

  for (const instruction of instructions) {
    if (instruction.__typename === 'TimelineTerminateTimeline' && instruction.direction !== 'Top') terminated = true;
    if (instruction.entry) addEntry(instruction.entry);
    for (const entry of array(instruction.entries)) addEntry(entry);
    for (const child of array(instruction.moduleItems)) addItem(at(child, 'item', 'itemContent'));
  }
  // Losing every post on a page means the post format moved, not that the page was empty.
  if (seen > 0 && posts.length === 0) {
    throw new WrapperError('RESPONSE_CHANGED', 'parse', 'X returned posts in a format this wrapper does not recognise');
  }
  return { posts, hasMore: hasMore && !terminated && seen > 0 };
}
