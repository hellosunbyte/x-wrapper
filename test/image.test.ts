import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchImage, imageUrl } from '../src/image.js';

const url = 'https://pbs.twimg.com/media/abc.jpg';
const respond = (body: BodyInit | null, init?: ResponseInit): typeof fetch => async () => new Response(body, init);
const jpeg = { headers: { 'content-type': 'image/jpeg' } };

test('downloads a medium-size image without following redirects', async () => {
  let seen: { url: string; redirect: string | undefined } | undefined;
  const image = await fetchImage(`${url}?format=jpg&name=orig`, async (input, init) => {
    seen = { url: String(input), redirect: init?.redirect };
    return new Response('bytes', jpeg);
  });
  assert.deepEqual(seen, { url: `${url}?format=jpg&name=medium`, redirect: 'error' });
  assert.deepEqual([image.data.toString(), image.mimeType], ['bytes', 'image/jpeg']);
});

test('accepts only post images on the X image host', () => {
  for (const bad of [
    'http://pbs.twimg.com/media/a.jpg', 'https://pbs.twimg.com.evil.example/media/a.jpg', 'https://pbs.twimg.com@evil.example/media/a.jpg',
    'https://user:pass@pbs.twimg.com/media/a.jpg', 'https://pbs.twimg.com:8443/media/a.jpg', 'https://pbs.twimg.com/media/../other',
    'http://127.0.0.1/media/a.jpg', 'file:///etc/passwd', 'nonsense',
  ]) assert.throws(() => imageUrl(bad), { code: 'INVALID_OPTIONS' }, bad);
});

test('rejects errors, other content and oversized images', async () => {
  await assert.rejects(fetchImage(url, respond('', { status: 404 })), { code: 'IMAGE_FAILED', message: /404/ });
  await assert.rejects(fetchImage(url, respond('<html>', { headers: { 'content-type': 'text/html' } })), { code: 'IMAGE_FAILED' });
  await assert.rejects(fetchImage(url, respond(new Uint8Array(5 * 1024 * 1024 + 1), jpeg)), { message: /5 MB/ });
  await assert.rejects(fetchImage(url, async () => { throw new TypeError('network'); }), { code: 'IMAGE_FAILED' });
});
