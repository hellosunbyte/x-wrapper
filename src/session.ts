import { chmod, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium, type BrowserContext } from 'playwright';
import { WrapperError } from './errors.js';

export type SessionOptions = {
  /** Browser profile holding the X login. Treat it like a password. */
  profileDir?: string;
  /** Off by default: X refuses headless browsers with HTTP 403. */
  headless?: boolean;
  /** Use installed Google Chrome instead of Playwright's Chromium. */
  channel?: 'chrome';
};

export const defaultProfileDir = (): string => process.env.X_WRAPPER_PROFILE ?? join(homedir(), '.x-wrapper', 'profile');

export async function openContext(options: SessionOptions = {}): Promise<BrowserContext> {
  const profileDir = options.profileDir ?? defaultProfileDir();
  try {
    await mkdir(profileDir, { recursive: true, mode: 0o700 });
    await chmod(profileDir, 0o700); // The profile contains session cookies.
    return await chromium.launchPersistentContext(profileDir, {
      headless: options.headless ?? false,
      viewport: { width: 1280, height: 1000 },
      serviceWorkers: 'block', // Requests made inside a service worker are invisible to page events.
      ...(options.channel ? { channel: options.channel } : {}),
    });
  } catch (cause) {
    throw new WrapperError('BROWSER_START_FAILED', 'launch',
      'Could not start the browser. Run "npm run browser:install", and check that no other wrapper process is using this profile', { cause });
  }
}

export async function isLoggedIn(context: BrowserContext): Promise<boolean> {
  const cookies = await context.cookies('https://x.com');
  return cookies.some(cookie => cookie.name === 'auth_token' && cookie.value !== '');
}

/**
 * Saves an existing X session from the `auth_token` cookie, without visiting X.
 * An expired token is only discovered when X is next opened.
 */
export async function loginWithCookie(authToken: string, options: SessionOptions = {}): Promise<void> {
  const value = authToken.trim();
  if (!/^[0-9a-f]{40}$/i.test(value)) { // Never echo the value: it is a full-account credential.
    throw new WrapperError('INVALID_OPTIONS', 'login', 'auth_token must be the 40-character value of the X auth_token cookie');
  }
  const context = await openContext(options);
  try {
    await context.addCookies([{
      name: 'auth_token', value, domain: '.x.com', path: '/', httpOnly: true, secure: true, sameSite: 'None',
      expires: Math.floor(Date.now() / 1000) + 180 * 86_400, // Without an expiry the browser would not save it.
    }]);
  } finally {
    await context.close();
  }
}

/** Opens a visible browser and waits for the user to sign in themselves. */
export async function login(options: Omit<SessionOptions, 'headless'> = {}, timeoutMs = 300_000): Promise<void> {
  const context = await openContext({ ...options, headless: false });
  try {
    if (await isLoggedIn(context)) return;
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://x.com/login', { waitUntil: 'domcontentloaded' });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await isLoggedIn(context)) {
        await new Promise(resolve => setTimeout(resolve, 3_000)); // Let the app finish writing its session.
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 1_000));
    }
    throw new WrapperError('LOGIN_TIMEOUT', 'login', 'Login was not completed in time');
  } catch (cause) {
    if (cause instanceof WrapperError) throw cause;
    throw new WrapperError('NAVIGATION_FAILED', 'login', 'The login window closed or could not load X', { cause });
  } finally {
    await context.close().catch(() => {});
  }
}
