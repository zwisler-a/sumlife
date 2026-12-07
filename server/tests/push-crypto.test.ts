// Unit tests for server/pb_hooks/lib/pushCrypto.js, checked against node:crypto (an independent
// implementation) and the published RFC 6979 / RFC 8291 test vectors.
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { decryptPushBody, type PushCryptoLib } from './push-support';

const require = createRequire(import.meta.url);
const pc = require('../pb_hooks/lib/pushCrypto.js') as PushCryptoLib;

const bytes = (b: Buffer | Uint8Array) => Array.from(b);
const rnd = (n: number) => bytes(crypto.randomBytes(n));
const b64u = (b: number[] | Buffer) => Buffer.from(b).toString('base64url');

describe('encoding', () => {
  it('base64url round-trips and matches Buffer for every length', () => {
    for (let len = 0; len < 40; len++) {
      const data = rnd(len);
      const enc = pc.base64UrlEncode(data);
      expect(enc).toBe(Buffer.from(data).toString('base64url'));
      expect(pc.base64UrlDecode(enc)).toEqual(data);
      // standard base64 with padding is accepted too
      expect(pc.base64UrlDecode(Buffer.from(data).toString('base64'))).toEqual(data);
    }
    expect(() => pc.base64UrlDecode('ab$c')).toThrow();
  });

  it('encodes UTF-8 like Buffer (umlauts, emoji)', () => {
    for (const s of ['', 'abc', 'Frühstück', 'Ø 1.850 kcal', '😀 ok', 'ß€']) {
      expect(pc.utf8Encode(s)).toEqual(bytes(Buffer.from(s, 'utf8')));
    }
  });
});

describe('hashes', () => {
  it('sha256 matches node for many lengths (block boundaries included)', () => {
    for (const len of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 5000]) {
      const data = rnd(len);
      expect(b64u(pc.sha256(data))).toBe(
        crypto.createHash('sha256').update(Buffer.from(data)).digest('base64url'),
      );
    }
  });

  it('hmac-sha256 matches node (short and long keys)', () => {
    for (const keyLen of [0, 16, 32, 64, 65, 100]) {
      const key = rnd(keyLen);
      const data = rnd(77);
      expect(b64u(pc.hmacSha256(key, data))).toBe(
        crypto.createHmac('sha256', Buffer.from(key)).update(Buffer.from(data)).digest('base64url'),
      );
    }
  });

  it('hkdf matches node', () => {
    const salt = rnd(16);
    const ikm = rnd(32);
    const info = rnd(20);
    for (const len of [12, 16, 32]) {
      const expected = Buffer.from(
        crypto.hkdfSync('sha256', Buffer.from(ikm), Buffer.from(salt), Buffer.from(info), len),
      );
      expect(b64u(pc.hkdf(salt, ikm, info, len))).toBe(b64u(expected));
    }
  });
});

describe('AES-128-GCM', () => {
  it('matches node for lengths around block boundaries', () => {
    for (const len of [0, 1, 15, 16, 17, 31, 32, 33, 100, 4000]) {
      const key = crypto.randomBytes(16);
      const iv = crypto.randomBytes(12);
      const plain = crypto.randomBytes(len);
      const cipher = crypto.createCipheriv('aes-128-gcm', key, iv);
      const expected = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
      expect(b64u(pc.aes128GcmEncrypt(bytes(key), bytes(iv), bytes(plain)))).toBe(b64u(expected));
    }
  });
});

describe('P-256', () => {
  it('derives the same public key and ECDH secret as node', () => {
    for (let i = 0; i < 5; i++) {
      const a = crypto.createECDH('prime256v1');
      a.generateKeys();
      const b = crypto.createECDH('prime256v1');
      b.generateKeys();
      expect(b64u(pc.publicKeyFromPrivate(bytes(a.getPrivateKey())))).toBe(b64u(a.getPublicKey()));
      expect(b64u(pc.ecdh(bytes(a.getPrivateKey()), bytes(b.getPublicKey())))).toBe(
        b64u(a.computeSecret(b.getPublicKey())),
      );
    }
  });

  it('accepts private keys with dropped leading zero bytes (as node encodes them)', () => {
    const full = new Array<number>(32).fill(0);
    full[31] = 7;
    const short = full.slice(1);
    expect(b64u(pc.publicKeyFromPrivate(short))).toBe(b64u(pc.publicKeyFromPrivate(full)));
    expect(() => pc.publicKeyFromPrivate([])).toThrow();
    expect(() => pc.publicKeyFromPrivate(new Array<number>(33).fill(1))).toThrow();
  });

  it('rejects public keys that are not on the curve', () => {
    const a = crypto.createECDH('prime256v1');
    a.generateKeys();
    const pub = bytes(a.getPublicKey());
    pub[64] = (pub[64] ?? 0) ^ 1;
    expect(() => pc.decodePoint(pub)).toThrow();
    expect(() => pc.ecdh(rnd(32), pub)).toThrow();
    expect(() => pc.decodePoint(pub.slice(0, 33))).toThrow();
  });

  it('generates valid key pairs from the injected rng', () => {
    const kp = pc.generateKeyPair(rnd);
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(kp.privateKey));
    expect(b64u(kp.publicKey)).toBe(b64u(ecdh.getPublicKey()));
  });

  it('ECDSA signatures verify with node (ieee-p1363)', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = privateKey.export({ format: 'jwk' });
    const d = bytes(Buffer.from(jwk.d!, 'base64url'));
    for (const msg of ['', 'hello', 'x'.repeat(500)]) {
      const sig = pc.ecdsaSign(d, pc.utf8Encode(msg));
      expect(sig).toHaveLength(64);
      expect(
        crypto.verify(
          'sha256',
          Buffer.from(msg),
          { key: publicKey, dsaEncoding: 'ieee-p1363' },
          Buffer.from(sig),
        ),
      ).toBe(true);
    }
  });

  it('uses RFC 6979 deterministic nonces (A.2.5 P-256/SHA-256 "sample")', () => {
    const x = bytes(
      Buffer.from('C9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721', 'hex'),
    );
    const sig = pc.ecdsaSign(x, pc.utf8Encode('sample'));
    const r = Buffer.from(sig.slice(0, 32)).toString('hex').toUpperCase();
    const s = BigInt('0x' + Buffer.from(sig.slice(32)).toString('hex'));
    expect(r).toBe('EFD48B2AACB6A8FD1140DD9CD45E81D69D2C877B56AAF991C34D0EA84EAF3716');
    const n = BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551');
    const expectedS = BigInt('0xF7CB1C942D657C41D436C7A1B6E29F65F3E900DBB9AFF4064DC4AB2F843ACDA8');
    // we emit the low-s form of the same signature
    expect(s).toBe(expectedS > n / 2n ? n - expectedS : expectedS);
  });
});

describe('VAPID', () => {
  const pair = () => {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    return { pub: ecdh.getPublicKey(), priv: ecdh.getPrivateKey() };
  };

  it('parses matching keys and rejects mismatched ones', () => {
    const a = pair();
    const b = pair();
    const parsed = pc.parseVapidKeys(b64u(a.pub), b64u(a.priv));
    expect(parsed.publicKey).toEqual(bytes(a.pub));
    expect(() => pc.parseVapidKeys(b64u(a.pub), b64u(b.priv))).toThrow(/match/);
    expect(() => pc.parseVapidKeys('abc', b64u(a.priv))).toThrow();
  });

  it('signs an ES256 JWT with aud/exp/sub that node can verify', () => {
    const a = pair();
    const jwt = pc.vapidJwt('https://push.example.net', 'mailto:a@b.invalid', bytes(a.priv), 1000);
    const [h, c, s] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h!, 'base64url').toString())).toEqual({
      typ: 'JWT',
      alg: 'ES256',
    });
    expect(JSON.parse(Buffer.from(c!, 'base64url').toString())).toEqual({
      aud: 'https://push.example.net',
      exp: 1000 + 12 * 3600,
      sub: 'mailto:a@b.invalid',
    });
    const key = crypto.createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: a.pub.subarray(1, 33).toString('base64url'),
        y: a.pub.subarray(33).toString('base64url'),
      },
      format: 'jwk',
    });
    expect(
      crypto.verify(
        'sha256',
        Buffer.from(`${h}.${c}`),
        { key, dsaEncoding: 'ieee-p1363' },
        Buffer.from(s!, 'base64url'),
      ),
    ).toBe(true);
  });

  it('derives the audience from the endpoint origin', () => {
    expect(pc.endpointOrigin('https://fcm.googleapis.com/fcm/send/abc')).toBe(
      'https://fcm.googleapis.com',
    );
    expect(pc.endpointOrigin('http://127.0.0.1:9000/push/1?x=1')).toBe('http://127.0.0.1:9000');
    expect(() => pc.endpointOrigin('ftp://x')).toThrow();
  });
});

describe('RFC 8291 message encryption', () => {
  it('reproduces the RFC 8291 appendix A example', () => {
    const d = (s: string) => bytes(Buffer.from(s, 'base64url'));
    const asPrivate = d('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw');
    const body = pc.encryptPayload(
      d('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'),
      d('BTBZMqHH6r4Tts7J_aSIgg'),
      pc.utf8Encode('When I grow up, I want to be a watermelon'),
      () => {
        throw new Error('no randomness expected');
      },
      {
        asKeyPair: { privateKey: asPrivate, publicKey: pc.publicKeyFromPrivate(asPrivate) },
        salt: d('DGv6ra1nlYgDCS1FRnbzlw'),
      },
    );
    expect(b64u(body)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('produces messages a browser-side decrypt (node:crypto) can read', () => {
    const ua = crypto.createECDH('prime256v1');
    ua.generateKeys();
    const auth = crypto.randomBytes(16);
    const payload = { title: 'Zeit fürs Frühstück', body: 'Tippe hier 😀', url: '/' };
    const body = pc.encryptPayload(
      bytes(ua.getPublicKey()),
      bytes(auth),
      pc.utf8Encode(JSON.stringify(payload)),
      rnd,
    );
    const plain = decryptPushBody(Buffer.from(body), ua, auth);
    expect(JSON.parse(plain)).toEqual(payload);
  });

  it('builds a complete push request with VAPID headers', () => {
    const vapid = crypto.createECDH('prime256v1');
    vapid.generateKeys();
    const ua = crypto.createECDH('prime256v1');
    ua.generateKeys();
    const auth = crypto.randomBytes(16);
    const req = pc.buildPushRequest(
      {
        endpoint: 'https://push.example.net/send/abc',
        keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) },
      },
      { title: 'Deine Woche' },
      {
        publicKey: bytes(vapid.getPublicKey()),
        privateKey: bytes(vapid.getPrivateKey()),
        subject: 'mailto:x@y.invalid',
      },
      1_800_000_000_000,
      rnd,
    );
    expect(req.url).toBe('https://push.example.net/send/abc');
    expect(req.method).toBe('POST');
    expect(req.headers['Content-Encoding']).toBe('aes128gcm');
    expect(Number(req.headers.TTL)).toBeGreaterThan(0);
    expect(req.headers.Authorization).toMatch(
      new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${b64u(vapid.getPublicKey())}$`),
    );
    expect(JSON.parse(decryptPushBody(Buffer.from(req.body), ua, auth))).toEqual({
      title: 'Deine Woche',
    });
  });

  it('rejects invalid subscription keys and oversized payloads', () => {
    const ua = crypto.createECDH('prime256v1');
    ua.generateKeys();
    expect(() => pc.encryptPayload(rnd(65), rnd(16), [1], rnd)).toThrow();
    expect(() => pc.encryptPayload(bytes(ua.getPublicKey()), rnd(10), [1], rnd)).toThrow();
    expect(() =>
      pc.encryptPayload(bytes(ua.getPublicKey()), rnd(16), new Array(5000).fill(65), rnd),
    ).toThrow(/too large/);
  });
});
