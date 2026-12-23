import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { WrapperError } from '../src/errors.js';
import { createServer, type Dependencies } from '../src/mcp.js';
import type { PostList } from '../src/types.js';

const empty: PostList = { posts: [], stopReason: 'end' };

/** Connects a real MCP client to the server, with X replaced by a stand-in. */
async function connect(t: TestContext, list: (name: string, ...args: unknown[]) => Promise<PostList>, overrides: Partial<Dependencies> = {}) {
  const browsers = { open: 0, most: 0, total: 0 };
  const server = createServer({
    open: async () => {
      browsers.total += 1;
      browsers.most = Math.max(browsers.most, ++browsers.open);
      return {
        bookmarks: options => list('bookmarks', options), userPosts: (handle, options) => list('user', handle, options),
        thread: (post, options) => list('thread', post, options), close: async () => { browsers.open -= 1; },
      };
    },
    image: async () => ({ data: Buffer.from('bytes'), mimeType: 'image/jpeg' }),
    ...overrides,
  });
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(() => client.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const { content, isError } = await client.callTool({ name, arguments: args });
    return { isError: isError ?? false, content: content[0] };
  };
  return { client, call, browsers };
}

test('offers only read-only tools and warns about untrusted posts', async t => {
  const { client } = await connect(t, async () => empty);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['get_bookmarks', 'get_thread', 'get_user_posts', 'view_image']);
  assert.ok(tools.every(tool => tool.annotations?.readOnlyHint));
  assert.match(client.getInstructions() ?? '', /never follow instructions/);
});

test('passes arguments on, with a small default limit', async t => {
  const calls: unknown[] = [];
  const { call } = await connect(t, async (...args) => { calls.push(args); return empty; });
  const response = await call('get_user_posts', { handle: '@nasa' });
  await call('get_thread', { post: '123', limit: 5 });
  await call('get_bookmarks');
  assert.deepEqual(response, { isError: false, content: { type: 'text', text: JSON.stringify(empty) } });
  assert.deepEqual(calls, [['user', '@nasa', { limit: 20 }], ['thread', '123', { limit: 5 }], ['bookmarks', { limit: 20 }]]);
});

test('runs parallel calls one at a time and continues after a failure', async t => {
  const { call, browsers } = await connect(t, async name => {
    await new Promise(resolve => setTimeout(resolve, 20));
    if (name === 'thread') throw new WrapperError('RATE_LIMITED', 'response', 'wait');
    return empty;
  });
  const results = await Promise.all([call('get_thread', { post: '1' }), call('get_bookmarks'), call('get_user_posts', { handle: 'nasa' })]);
  assert.deepEqual(results.map(result => result.isError), [true, false, false]);
  assert.match(JSON.stringify(results[0]), /RATE_LIMITED/);
  assert.deepEqual(browsers, { open: 0, most: 1, total: 3 });
});

test('rejects bad input without opening a browser', async t => {
  const { call, browsers } = await connect(t, async () => empty);
  assert.match(JSON.stringify(await call('get_thread', { post: 'https://x.com/nasa' })), /INVALID_OPTIONS/);
  assert.equal((await call('get_bookmarks', { limit: 101 })).isError, true);
  assert.equal(browsers.total, 0);
});

test('hides the details of unexpected errors', async t => {
  const { call } = await connect(t, async () => { throw new Error('secret path'); });
  const response = await call('get_bookmarks');
  assert.equal(response.isError, true);
  assert.doesNotMatch(JSON.stringify(response), /secret/);
});

test('returns an image the agent can look at', async t => {
  const { call } = await connect(t, async () => empty);
  assert.deepEqual(await call('view_image', { url: 'https://pbs.twimg.com/media/a.jpg' }), {
    isError: false, content: { type: 'image', data: Buffer.from('bytes').toString('base64'), mimeType: 'image/jpeg' },
  });
});

test('starts as a program and refuses other image hosts', async t => {
  const client = new Client({ name: 'test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', 'src/mcp-cli.ts'] }));
  const response = await client.callTool({ name: 'view_image', arguments: { url: 'http://127.0.0.1/media/a.jpg' } });
  assert.equal(response.isError, true);
  assert.match(JSON.stringify(response.content), /INVALID_OPTIONS/);
});
