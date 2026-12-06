// `pnpm vapid`: generates a VAPID key pair for Web Push (T13) and prints .env lines.
// Keys are base64url: the public key is the uncompressed P-256 point (65 bytes), the private key
// the 32-byte scalar — the same format as the `web-push` npm package.
// Usage: pnpm vapid [mailto:you@example.com]
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** Returns { publicKey, privateKey } as base64url strings. */
export function generateVapidKeys() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  const publicKey = Buffer.concat([Buffer.from([4]), x, y]).toString('base64url');
  return { publicKey, privateKey: jwk.d };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const subject = process.argv[2] ?? 'mailto:admin@example.invalid';
  const { publicKey, privateKey } = generateVapidKeys();
  console.log('# Web Push (VAPID) — add to your .env, keep the private key secret');
  console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
  console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
  console.log(`VAPID_SUBJECT=${subject}`);
}
