// T13: a local mock push service and fake browser subscriptions for Web Push tests.
// PocketBase runs with PUSH_ALLOW_HTTP=1 in e2e, so subscriptions may point at http://127.0.0.1.
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type PushMessage = {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
};

export type MockPushService = {
  origin: string;
  messages: PushMessage[];
  /** Status the next requests are answered with (default 201). */
  status: number;
  close: () => Promise<void>;
};

/** Starts an HTTP server that records every push request (like FCM/Mozilla autopush would). */
export async function startMockPushService(): Promise<MockPushService> {
  const service: MockPushService = {
    origin: '',
    messages: [],
    status: 201,
    close: async () => {},
  };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      service.messages.push({
        path: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks),
      });
      res.statusCode = service.status;
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  service.origin = `http://127.0.0.1:${port}`;
  service.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return service;
}

export type FakeSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  ecdh: crypto.ECDH;
  auth: Buffer;
};

/** A browser-like push subscription (P-256 key pair + auth secret) for an endpoint path. */
export function fakeSubscription(service: MockPushService, id = crypto.randomUUID()) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    endpoint: `${service.origin}/push/${id}`,
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: auth.toString('base64url'),
    },
    ecdh,
    auth,
  } satisfies FakeSubscription;
}

/** Decrypts an aes128gcm push body (RFC 8291) as the browser would. */
export function decryptPush(message: PushMessage, sub: FakeSubscription): unknown {
  const body = message.body;
  const salt = body.subarray(0, 16);
  const idlen = body[20]!;
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  const secret = sub.ecdh.computeSecret(asPublic);
  const info = Buffer.concat([
    Buffer.from('WebPush: info\0'),
    sub.ecdh.getPublicKey(),
    Buffer.from(asPublic),
  ]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, sub.auth, info, 32));
  const derive = (label: string, len: number) =>
    Buffer.from(
      crypto.hkdfSync('sha256', ikm, salt, Buffer.from(`Content-Encoding: ${label}\0`), len),
    );
  const decipher = crypto.createDecipheriv(
    'aes-128-gcm',
    derive('aes128gcm', 16),
    derive('nonce', 12),
  );
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plain = Buffer.concat([
    decipher.update(ciphertext.subarray(0, ciphertext.length - 16)),
    decipher.final(),
  ]);
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  if (plain[end] !== 2) throw new Error('missing record delimiter');
  return JSON.parse(plain.subarray(0, end).toString('utf8'));
}

/** Verifies the VAPID Authorization header (RFC 8292) against the server's public key. */
export function verifyVapid(
  message: PushMessage,
  publicKeyB64: string,
): { aud: string; exp: number; sub: string } {
  const header = String(message.headers.authorization ?? '');
  const match = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header);
  if (!match) throw new Error(`unexpected Authorization header: ${header}`);
  const [, h, c, s, k] = match;
  if (k !== publicKeyB64) throw new Error('VAPID key mismatch');
  const pub = Buffer.from(publicKeyB64, 'base64url');
  const key = crypto.createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: pub.subarray(1, 33).toString('base64url'),
      y: pub.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  });
  const ok = crypto.verify(
    'sha256',
    Buffer.from(`${h}.${c}`),
    { key, dsaEncoding: 'ieee-p1363' },
    Buffer.from(s!, 'base64url'),
  );
  if (!ok) throw new Error('invalid VAPID signature');
  return JSON.parse(Buffer.from(c!, 'base64url').toString('utf8')) as {
    aud: string;
    exp: number;
    sub: string;
  };
}

/** Local wall-clock time "HH:MM" and date of an instant in a time zone. */
export function localNow(tz: string, ms = Date.now()): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}
