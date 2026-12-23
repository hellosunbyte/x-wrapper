import { WrapperError } from './errors.js';

export type Image = { data: Buffer; mimeType: string };

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const failed = (message: string, options?: ErrorOptions) => new WrapperError('IMAGE_FAILED', 'image', message, options);

/** Accepts only post images on X's image host, so a link planted in a post cannot reach anything else. */
export function imageUrl(input: string): URL {
  const url = URL.canParse(input) ? new URL(input) : undefined;
  if (url?.origin !== 'https://pbs.twimg.com' || url.username || url.password || !url.pathname.startsWith('/media/')) {
    throw new WrapperError('INVALID_OPTIONS', 'image', 'url must be a post image starting with https://pbs.twimg.com/media/');
  }
  url.searchParams.set('name', 'medium'); // At most 1200 pixels wide or high: readable, but far smaller than the original.
  return url;
}

/** Downloads a post image at medium size. The X login is not used or sent. */
export async function fetchImage(input: string, request: typeof fetch = fetch): Promise<Image> {
  const url = imageUrl(input);
  try {
    // A redirect could lead away from the allowed host, so it is an error.
    const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok || !response.body) throw failed(`X returned HTTP ${response.status} for the image`);
    const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!/^image\/(jpeg|png|webp|gif)$/.test(mimeType)) throw failed('X did not return a supported image');
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) throw failed('The image is larger than 5 MB');
      chunks.push(chunk);
    }
    return { data: Buffer.concat(chunks), mimeType };
  } catch (cause) {
    if (cause instanceof WrapperError) throw cause;
    throw failed('Could not download the image', { cause });
  }
}
