#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { bookmarksRequest, searchRequest, threadRequest, userRequest, XClient } from './client.js';
import { WrapperError } from './errors.js';
import { login, type SessionOptions } from './session.js';

const USAGE = `Usage: x-wrapper <command> [options]

  login                 Sign in to X in a browser window (once)
  bookmarks             Your bookmarks
  user <handle>         Posts by an account
  search <query>        Search posts, newest first (--top for top results)
  thread <id|url>       A post with its replies

  --limit <n>   Maximum posts (default 100)
  --headless    Hide the browser (X currently refuses this)
  --chrome      Use installed Google Chrome

Set X_WRAPPER_PROFILE to change where the login is stored.`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      limit: { type: 'string' }, top: { type: 'boolean' }, headless: { type: 'boolean' },
      chrome: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, ...rest] = positionals;
  if (values.help || !command) { console.log(USAGE); return; }

  const session: SessionOptions = { headless: values.headless ?? false, ...(values.chrome ? { channel: 'chrome' } : {}) };
  if (command === 'login') {
    console.error('Sign in using the browser window. It closes by itself when you are done.');
    await login(values.chrome ? { channel: 'chrome' } : {});
    console.error('Logged in.');
    return;
  }

  const list = values.limit === undefined ? {} : { limit: Number(values.limit) };
  const argument = rest.join(' ');
  const search = { ...list, sort: values.top ? 'top' as const : 'latest' as const };
  const commands: Record<string, { check: () => unknown; run: (client: XClient) => Promise<unknown> }> = {
    bookmarks: { check: () => bookmarksRequest(list), run: client => client.bookmarks(list) },
    user: { check: () => userRequest(argument, list), run: client => client.userPosts(argument, list) },
    search: { check: () => searchRequest(argument, search), run: client => client.search(argument, search) },
    thread: { check: () => threadRequest(argument, list), run: client => client.thread(argument, list) },
  };
  const selected = Object.hasOwn(commands, command) ? commands[command] : undefined;
  if (!selected) throw new WrapperError('INVALID_OPTIONS', 'cli', `Unknown command "${command}"; use --help`);
  selected.check(); // Reject bad input before starting a browser.

  const client = await XClient.open(session);
  try {
    console.log(JSON.stringify(await selected.run(client), null, 2));
  } finally {
    await client.close();
  }
}

main().catch((error: unknown) => {
  process.exitCode = 1;
  console.error(JSON.stringify(error instanceof WrapperError ? error.toJSON()
    : { code: 'INVALID_OPTIONS', stage: 'cli', message: error instanceof Error ? error.message : String(error) }));
});
