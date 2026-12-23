# X website wrapper

Unofficial, read-only client for X that uses your own logged-in browser session instead of the paid API.

Like `notebooklm-py`, it saves a browser session once and reuses it. The wrapper then opens
X pages in that browser and reads the posts embedded in the page, then the timeline responses X's web app
requests for itself while scrolling. It does not build requests to X's private endpoints, so there are no query IDs or signed headers to maintain.

## Setup

```sh
npm install
npm run browser:install
npm run x -- login --cookie
```

`login --cookie` reuses a session from a browser where you are already signed in to X. In Chrome, open x.com, then
Developer Tools > Application > Cookies > `https://x.com`, and copy the value of `auth_token`. The command asks for it
without showing it. Signing out of X in that browser ends this session too.

To sign in through a separate browser window instead, run `npm run x -- login`.

## Command line

```sh
npm run --silent x -- bookmarks --limit 200 > bookmarks.json
npm run --silent x -- user @nasa --limit 50
npm run --silent x -- search "from:nasa moon" --top
npm run --silent x -- thread https://x.com/nasa/status/123
```

`user` lists the account's own posts, without replies to others or reposts.

Results are JSON on stdout. Errors are JSON on stderr with exit status 1. A browser window
opens while a command runs, because X refuses headless browsers (HTTP 403 when checked on 2026-12-22).

## MCP server

Lets an AI agent read X through the same saved login. Build it, then add it to Claude Code from this folder:

```sh
npm run build
claude mcp add --scope user x -- node "$PWD/dist/mcp-cli.js"
```

Other MCP clients need the command `node` with the full path to `dist/mcp-cli.js` as its argument.

| Tool | Returns |
|---|---|
| `get_user_posts` | Posts by one account |
| `get_thread` | A post with its replies |
| `get_bookmarks` | Your bookmarks |
| `view_image` | One post image, for the agent to look at |

Post lists hold image links and alt text, 20 posts by default and 100 at most. `view_image` downloads only from
`https://pbs.twimg.com/media/`, at medium size and without your login. Calls that open X run one at a time. There is no
search tool, because search has not worked yet (see Status).

Whatever the agent reads, including your bookmarks, goes to the AI provider behind it. Posts can contain text meant to
manipulate an agent. These tools cannot post or change anything on X, but consider what other tools that agent has.

## Library

```ts
import { XClient } from 'x-website-wrapper';

const x = await XClient.open();
try {
  const { posts, stopReason } = await x.bookmarks({ limit: 200 });
} finally {
  await x.close();
}
```

`stopReason` says whether the list is complete: `end` (X reported no more posts), `limit`, `idle`
(nothing more loaded, possibly incomplete) or `rate-limited` (partial result).

## Status

Checked against X with a logged-in account on 2026-12-23:

- `user` and `thread` return posts, and `user` was checked past the first page.
- `bookmarks` was only checked on an account with no bookmarks, where it returns an empty list.
- The MCP server returned posts and an image to a test client.
- `search` has not returned posts yet. X answered `ProductDisabled ... DenySuspendedUsers` for the test account.

The automated tests are offline and use synthetic responses. If X uses a different operation name, the `CONTENT_TIMEOUT` error lists the names it did use; update them in `src/client.ts`.

## Limits

- X's terms prohibit automated access without permission. Your account could be limited or suspended,
  so consider a secondary account and keep volumes low.
- `auth_token` gives full access to your account. Do not paste it into chats, issues or command arguments.
- The login is stored in `~/.x-wrapper/profile` (override with `X_WRAPPER_PROFILE`). Anyone with that folder
  can use your account. Never commit or share it.
- One process can use a profile at a time.
- X can change its web app at any time. A changed format fails with `RESPONSE_CHANGED`.
- The wrapper does not retry rate limits or work around login challenges.

## Development

`npm test` runs offline against synthetic data. `src/parse.ts` turns responses into posts,
`src/collect.ts` opens pages and scrolls, `src/session.ts` handles login, `src/client.ts` is the public API, `src/image.ts`
downloads images, and `src/mcp.ts` defines the MCP tools.
