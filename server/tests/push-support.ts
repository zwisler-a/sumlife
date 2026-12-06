// Shared helpers for the push tests: types of the plain-JS hook libraries and an independent
// RFC 8291 decrypt (what a browser does) built on node:crypto.
import crypto from 'node:crypto';

export type Bytes = number[];

export type PushCryptoLib = {
  base64UrlEncode: (b: Bytes) => string;
  base64UrlDecode: (s: string) => Bytes;
  utf8Encode: (s: string) => Bytes;
  sha256: (b: Bytes) => Bytes;
  hmacSha256: (k: Bytes, d: Bytes) => Bytes;
  hkdf: (salt: Bytes, ikm: Bytes, info: Bytes, len: number) => Bytes;
  aes128GcmEncrypt: (key: Bytes, iv: Bytes, plain: Bytes) => Bytes;
  decodePoint: (b: Bytes) => [bigint, bigint];
  publicKeyFromPrivate: (d: Bytes) => Bytes;
  generateKeyPair: (rng: (n: number) => Bytes) => { privateKey: Bytes; publicKey: Bytes };
  ecdh: (d: Bytes, pub: Bytes) => Bytes;
  ecdsaSign: (d: Bytes, msg: Bytes) => Bytes;
  endpointOrigin: (endpoint: string) => string;
  parseVapidKeys: (pub: string, priv: string) => { publicKey: Bytes; privateKey: Bytes };
  vapidJwt: (aud: string, sub: string, d: Bytes, nowSec: number, ttl?: number) => string;
  encryptPayload: (
    uaPublic: Bytes,
    auth: Bytes,
    plain: Bytes,
    rng: (n: number) => Bytes,
    options?: { asKeyPair?: { privateKey: Bytes; publicKey: Bytes }; salt?: Bytes },
  ) => Bytes;
  buildPushRequest: (
    sub: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: unknown,
    vapid: { publicKey: Bytes; privateKey: Bytes; subject: string },
    nowMs: number,
    rng: (n: number) => Bytes,
  ) => { url: string; method: string; headers: Record<string, string>; body: Bytes };
};

/** Decrypts an aes128gcm Web Push body (single record) with the subscriber's ECDH key. */
export function decryptPushBody(body: Buffer, ua: crypto.ECDH, auth: Buffer): string {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20]!;
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  if (rs < 18 || ciphertext.length > rs) throw new Error('unexpected record size');
  const ecdhSecret = ua.computeSecret(asPublic);
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0'),
    ua.getPublicKey(),
    Buffer.from(asPublic),
  ]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdhSecret, auth, keyInfo, 32));
  const cek = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
  );
  const nonce = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const padded = Buffer.concat([
    decipher.update(ciphertext.subarray(0, ciphertext.length - 16)),
    decipher.final(),
  ]);
  // strip padding: last non-zero byte must be the 0x02 last-record delimiter
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  if (padded[end] !== 2) throw new Error('missing record delimiter');
  return padded.subarray(0, end).toString('utf8');
}
