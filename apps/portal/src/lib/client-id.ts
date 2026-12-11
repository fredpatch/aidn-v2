/** ANO-13 (Portal) - client-side idempotency identifiers (e.g. a PAC
 *  clientSubmissionId), lowercase UUID-v4 shaped:
 *  xxxxxxxx-xxxx-4xxx-[89ab]xxx-xxxxxxxxxxxx.
 *
 *  `crypto.randomUUID()` exists only in secure contexts (HTTPS or
 *  localhost); on a plain-HTTP origin it is undefined and calling it throws.
 *  `crypto.getRandomValues()` has no such restriction, so it backs the
 *  fallback; Math.random is the last resort, enough for an identifier that
 *  only has to be unique per user submission (never a secret). */

type CryptoLike = {
  randomUUID?: () => string;
  getRandomValues?: <T extends ArrayBufferView | null>(array: T) => T;
};

function randomBytes(cryptoApi: CryptoLike | undefined): Uint8Array {
  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

/** RFC 4122 version 4 from 16 random bytes. */
export function uuidV4FromBytes(bytes: Uint8Array): string {
  const b = Uint8Array.from(bytes);
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // variant 10xx: 8, 9, a or b
  const hex = Array.from(b, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createClientId(): string {
  const cryptoApi = (globalThis as { crypto?: CryptoLike }).crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID().toLowerCase();
  return uuidV4FromBytes(randomBytes(cryptoApi));
}
