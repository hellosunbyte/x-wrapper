import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isLoggedIn, loginWithCookie, openContext } from '../src/session.js';

const TOKEN = '0123456789abcdef'.repeat(3).slice(0, 40); // Synthetic.

test('a cookie login survives a browser restart in a private profile', async () => {
  const profileDir = join(await mkdtemp(join(tmpdir(), 'x-wrapper-')), 'profile');
  const options = { profileDir, headless: true };
  try {
    const before = await openContext(options);
    assert.equal(await isLoggedIn(before), false);
    await before.close();

    await loginWithCookie(` ${TOKEN}\n`, options);

    const after = await openContext(options);
    assert.equal(await isLoggedIn(after), true);
    await after.close();
    assert.equal((await stat(profileDir)).mode & 0o777, 0o700);
  } finally {
    await rm(join(profileDir, '..'), { recursive: true, force: true });
  }
});

test('rejects a malformed token without repeating it', async () => {
  await assert.rejects(loginWithCookie('auth_token=secret'), (error: Error) => {
    assert.equal((error as Error & { code: string }).code, 'INVALID_OPTIONS');
    assert.doesNotMatch(error.message, /secret/);
    return true;
  });
});
