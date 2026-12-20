import { createHmac, timingSafeEqual } from 'node:crypto';

/** HMAC-SHA512 over the raw request body, hex encoded, in the given header. */
export function verifyHmacSha512(
  headers: Record<string, string | string[] | undefined>,
  rawBody: string,
  secret: string,
  header = 'x-signature',
): boolean {
  const sig = headers[header];
  if (typeof sig !== 'string' || !/^[0-9a-f]+$/i.test(sig)) return false;
  const expected = createHmac('sha512', secret).update(rawBody).digest();
  const given = Buffer.from(sig, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function signHmacSha512(rawBody: string, secret: string): string {
  return createHmac('sha512', secret).update(rawBody).digest('hex');
}
