// Web Push crypto in plain JavaScript for the PocketBase JSVM (goja), see ADR "web push".
// The JSVM has no WebCrypto and no ECDSA/ECDH helpers, so this file implements what Web Push
// needs on top of BigInt and plain number arrays:
//   - SHA-256, HMAC-SHA-256, HKDF (RFC 5869)
//   - AES-128-GCM encryption (FIPS 197 + SP 800-38D)
//   - NIST P-256: key derivation, ECDH, ECDSA signatures with RFC 6979 deterministic nonces
//   - VAPID JWT (RFC 8292) and message encryption (RFC 8291, "aes128gcm" RFC 8188)
// Everything is verified against node:crypto in server/tests/push-crypto.test.ts.
// Bytes are plain arrays of numbers 0..255. Randomness is injected (`rng(n)` → n bytes), so the
// file has no runtime dependencies and is deterministic under test.
// Load inside handlers with: const pushCrypto = require(`${__hooks}/lib/pushCrypto.js`);

// ---------------------------------------------------------------- bytes

function concatBytes() {
  const out = [];
  for (let i = 0; i < arguments.length; i++) {
    const part = arguments[i];
    for (let j = 0; j < part.length; j++) out.push(part[j] & 0xff);
  }
  return out;
}

function utf8Encode(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const d = str.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else
      out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url without padding (RFC 4648 §5), as used by VAPID and PushSubscription keys. */
function base64UrlEncode(bytes) {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  if (i < bytes.length) {
    const n = (bytes[i] << 16) | ((i + 1 < bytes.length ? bytes[i + 1] : 0) << 8);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63];
  }
  return out;
}

/** Decodes base64url or standard base64 (padding optional). Throws on invalid characters. */
function base64UrlDecode(str) {
  const clean = String(str).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const out = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = B64.indexOf(clean[i]);
    if (v < 0) throw new Error('invalid base64');
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return out;
}

function bytesToBigInt(bytes) {
  let n = 0n;
  for (let i = 0; i < bytes.length; i++) n = (n << 8n) | BigInt(bytes[i]);
  return n;
}

function bigIntToBytes(n, length) {
  const out = new Array(length);
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

// ---------------------------------------------------------------- SHA-256 / HMAC / HKDF

const K256 = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256(bytes) {
  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const len = bytes.length;
  const msg = bytes.slice();
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len * 8) >>> 0;
  msg.push(
    (bitLenHi >>> 24) & 0xff,
    (bitLenHi >>> 16) & 0xff,
    (bitLenHi >>> 8) & 0xff,
    bitLenHi & 0xff,
    (bitLenLo >>> 24) & 0xff,
    (bitLenLo >>> 16) & 0xff,
    (bitLenLo >>> 8) & 0xff,
    bitLenLo & 0xff,
  );
  const w = new Array(64);
  for (let off = 0; off < msg.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K256[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  const out = [];
  for (let i = 0; i < 8; i++) {
    out.push((h[i] >>> 24) & 0xff, (h[i] >>> 16) & 0xff, (h[i] >>> 8) & 0xff, h[i] & 0xff);
  }
  return out;
}

function hmacSha256(key, data) {
  let k = key.length > 64 ? sha256(key) : key.slice();
  while (k.length < 64) k.push(0);
  const ipad = k.map((b) => b ^ 0x36);
  const opad = k.map((b) => b ^ 0x5c);
  return sha256(concatBytes(opad, sha256(concatBytes(ipad, data))));
}

/** HKDF-SHA-256 (RFC 5869) with output length <= 32 bytes (all Web Push needs). */
function hkdf(salt, ikm, info, length) {
  if (length > 32) throw new Error('hkdf: length > 32 not supported');
  const prk = hmacSha256(salt, ikm);
  return hmacSha256(prk, concatBytes(info, [1])).slice(0, length);
}

// ---------------------------------------------------------------- AES-128-GCM

const SBOX = (() => {
  // computed from the multiplicative inverse in GF(2^8) + affine transform
  const sbox = new Array(256);
  let p = 1;
  let q = 1;
  do {
    p = p ^ ((p << 1) & 0xff) ^ (p & 0x80 ? 0x1b : 0);
    q ^= q << 1;
    q ^= q << 2;
    q ^= q << 4;
    q &= 0xff;
    if (q & 0x80) q ^= 0x09;
    const x = q ^ ((q << 1) | (q >> 7)) ^ ((q << 2) | (q >> 6)) ^ ((q << 3) | (q >> 5));
    sbox[p] = (x ^ ((q << 4) | (q >> 4)) ^ 0x63) & 0xff;
  } while (p !== 1);
  sbox[0] = 0x63;
  return sbox;
})();

function xtime(b) {
  return ((b << 1) ^ (b & 0x80 ? 0x1b : 0)) & 0xff;
}

function aesExpandKey(key) {
  if (key.length !== 16) throw new Error('AES-128 needs a 16-byte key');
  const w = key.slice();
  let rcon = 1;
  for (let i = 16; i < 176; i += 4) {
    let t = w.slice(i - 4, i);
    if (i % 16 === 0) {
      t = [SBOX[t[1]] ^ rcon, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]];
      rcon = xtime(rcon);
    }
    for (let j = 0; j < 4; j++) w.push(w[i - 16 + j] ^ t[j]);
  }
  return w;
}

function aesEncryptBlock(roundKeys, input) {
  const s = new Array(16);
  for (let i = 0; i < 16; i++) s[i] = input[i] ^ roundKeys[i];
  for (let round = 1; round <= 10; round++) {
    // SubBytes + ShiftRows
    const t = new Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) t[c * 4 + r] = SBOX[s[((c + r) % 4) * 4 + r]];
    }
    // MixColumns (skipped in the last round)
    if (round < 10) {
      for (let c = 0; c < 4; c++) {
        const a0 = t[c * 4];
        const a1 = t[c * 4 + 1];
        const a2 = t[c * 4 + 2];
        const a3 = t[c * 4 + 3];
        const all = a0 ^ a1 ^ a2 ^ a3;
        t[c * 4] = a0 ^ all ^ xtime(a0 ^ a1);
        t[c * 4 + 1] = a1 ^ all ^ xtime(a1 ^ a2);
        t[c * 4 + 2] = a2 ^ all ^ xtime(a2 ^ a3);
        t[c * 4 + 3] = a3 ^ all ^ xtime(a3 ^ a0);
      }
    }
    for (let i = 0; i < 16; i++) s[i] = t[i] ^ roundKeys[round * 16 + i];
  }
  return s;
}

/** Multiplication in GF(2^128) as defined by GCM (bit-reflected), on 16-byte blocks. */
function gfMul(x, y) {
  const z = new Array(16).fill(0);
  const v = y.slice();
  for (let i = 0; i < 128; i++) {
    if ((x[i >> 3] >> (7 - (i & 7))) & 1) {
      for (let j = 0; j < 16; j++) z[j] ^= v[j];
    }
    const lsb = v[15] & 1;
    for (let j = 15; j > 0; j--) v[j] = (v[j] >> 1) | ((v[j - 1] & 1) << 7);
    v[0] >>= 1;
    if (lsb) v[0] ^= 0xe1;
  }
  return z;
}

/** AES-128-GCM encryption with a 12-byte IV and no AAD. Returns ciphertext || 16-byte tag. */
function aes128GcmEncrypt(key, iv, plaintext) {
  if (iv.length !== 12) throw new Error('GCM needs a 12-byte IV');
  const rk = aesExpandKey(key);
  const h = aesEncryptBlock(rk, new Array(16).fill(0));
  const j0 = concatBytes(iv, [0, 0, 0, 1]);
  const counter = j0.slice();
  const out = [];
  for (let off = 0; off < plaintext.length; off += 16) {
    // inc32
    for (let i = 15; i >= 12; i--) {
      counter[i] = (counter[i] + 1) & 0xff;
      if (counter[i] !== 0) break;
    }
    const ks = aesEncryptBlock(rk, counter);
    const n = Math.min(16, plaintext.length - off);
    for (let i = 0; i < n; i++) out.push(plaintext[off + i] ^ ks[i]);
  }
  let x = new Array(16).fill(0);
  for (let off = 0; off < out.length; off += 16) {
    const block = new Array(16).fill(0);
    for (let i = 0; i < 16 && off + i < out.length; i++) block[i] = out[off + i];
    for (let i = 0; i < 16; i++) x[i] ^= block[i];
    x = gfMul(x, h);
  }
  const lenBlock = concatBytes([0, 0, 0, 0, 0, 0, 0, 0], bigIntToBytes(BigInt(out.length * 8), 8));
  for (let i = 0; i < 16; i++) x[i] ^= lenBlock[i];
  x = gfMul(x, h);
  const ek = aesEncryptBlock(rk, j0);
  const tag = x.map((b, i) => b ^ ek[i]);
  return concatBytes(out, tag);
}

// ---------------------------------------------------------------- P-256

const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n;
const GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n;

function mod(a, m) {
  const r = a % m;
  return r < 0n ? r + m : r;
}

function modInv(a, m) {
  let lo = mod(a, m);
  let hi = m;
  let x0 = 1n;
  let x1 = 0n;
  while (lo > 1n) {
    const q = hi / lo;
    [lo, hi] = [hi - q * lo, lo];
    [x0, x1] = [x1 - q * x0, x0];
  }
  if (lo === 0n) throw new Error('not invertible');
  return mod(x0, m);
}

// Jacobian coordinates [X, Y, Z]; infinity has Z = 0.
const INFINITY = [0n, 1n, 0n];

function pointDouble(pt) {
  const [x, y, z] = pt;
  if (z === 0n || y === 0n) return INFINITY;
  const yy = mod(y * y, P);
  const s = mod(4n * x * yy, P);
  const zz = mod(z * z, P);
  const m = mod(3n * (x - zz) * (x + zz), P); // a = -3
  const x3 = mod(m * m - 2n * s, P);
  const y3 = mod(m * (s - x3) - 8n * yy * yy, P);
  const z3 = mod(2n * y * z, P);
  return [x3, y3, z3];
}

function pointAdd(p1, p2) {
  if (p1[2] === 0n) return p2;
  if (p2[2] === 0n) return p1;
  const z1z1 = mod(p1[2] * p1[2], P);
  const z2z2 = mod(p2[2] * p2[2], P);
  const u1 = mod(p1[0] * z2z2, P);
  const u2 = mod(p2[0] * z1z1, P);
  const s1 = mod(p1[1] * p2[2] * z2z2, P);
  const s2 = mod(p2[1] * p1[2] * z1z1, P);
  if (u1 === u2) return s1 === s2 ? pointDouble(p1) : INFINITY;
  const h = mod(u2 - u1, P);
  const r = mod(s2 - s1, P);
  const hh = mod(h * h, P);
  const hhh = mod(h * hh, P);
  const v = mod(u1 * hh, P);
  const x3 = mod(r * r - hhh - 2n * v, P);
  const y3 = mod(r * (v - x3) - s1 * hhh, P);
  const z3 = mod(h * p1[2] * p2[2], P);
  return [x3, y3, z3];
}

function toAffine(pt) {
  if (pt[2] === 0n) throw new Error('point at infinity');
  const zi = modInv(pt[2], P);
  const zi2 = mod(zi * zi, P);
  return [mod(pt[0] * zi2, P), mod(pt[1] * zi2 * zi, P)];
}

/** k·point with a Montgomery ladder (same sequence of operations for every bit). */
function scalarMult(k, affine) {
  let r0 = INFINITY;
  let r1 = [affine[0], affine[1], 1n];
  for (let i = 255; i >= 0; i--) {
    if ((k >> BigInt(i)) & 1n) {
      r0 = pointAdd(r0, r1);
      r1 = pointDouble(r1);
    } else {
      r1 = pointAdd(r0, r1);
      r0 = pointDouble(r0);
    }
  }
  return toAffine(r0);
}

function isOnCurve(x, y) {
  if (x < 0n || x >= P || y < 0n || y >= P) return false;
  return mod(y * y - (x * x * x - 3n * x + B), P) === 0n;
}

/** Parses an uncompressed SEC1 point (65 bytes, 0x04 || X || Y) and checks it is on the curve. */
function decodePoint(bytes) {
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error('invalid P-256 public key');
  const x = bytesToBigInt(bytes.slice(1, 33));
  const y = bytesToBigInt(bytes.slice(33, 65));
  if (!isOnCurve(x, y)) throw new Error('public key is not on P-256');
  return [x, y];
}

function encodePoint(pt) {
  return concatBytes([4], bigIntToBytes(pt[0], 32), bigIntToBytes(pt[1], 32));
}

function privateScalar(bytes) {
  // Encoders such as Node's ECDH#getPrivateKey drop leading zero bytes (1 key in 256 is 31 bytes
  // long); the scalar is the same, so accept 1–32 bytes.
  if (bytes.length === 0 || bytes.length > 32) throw new Error('invalid P-256 private key');
  const d = bytesToBigInt(bytes);
  if (d <= 0n || d >= N) throw new Error('invalid P-256 private key');
  return d;
}

/** Uncompressed public key (65 bytes) for a 32-byte private key. */
function publicKeyFromPrivate(privateKey) {
  return encodePoint(scalarMult(privateScalar(privateKey), [GX, GY]));
}

/** Generates a key pair from `rng(n)`. Returns { privateKey, publicKey } as byte arrays. */
function generateKeyPair(rng) {
  for (;;) {
    const candidate = rng(32);
    const d = bytesToBigInt(candidate);
    if (d > 0n && d < N) {
      return { privateKey: candidate.slice(), publicKey: publicKeyFromPrivate(candidate) };
    }
  }
}

/** ECDH shared secret (X coordinate, 32 bytes). */
function ecdh(privateKey, publicKey) {
  const shared = scalarMult(privateScalar(privateKey), decodePoint(publicKey));
  return bigIntToBytes(shared[0], 32);
}

/** RFC 6979 §3.2 nonce generation for P-256 + SHA-256. */
function rfc6979Nonce(d, hash) {
  const x = bigIntToBytes(d, 32);
  const h1 = bigIntToBytes(mod(bytesToBigInt(hash), N), 32);
  let v = new Array(32).fill(1);
  let k = new Array(32).fill(0);
  k = hmacSha256(k, concatBytes(v, [0], x, h1));
  v = hmacSha256(k, v);
  k = hmacSha256(k, concatBytes(v, [1], x, h1));
  v = hmacSha256(k, v);
  for (;;) {
    v = hmacSha256(k, v);
    const candidate = bytesToBigInt(v);
    if (candidate > 0n && candidate < N) return candidate;
    k = hmacSha256(k, concatBytes(v, [0]));
    v = hmacSha256(k, v);
  }
}

/** ECDSA P-256 / SHA-256 signature as raw r || s (64 bytes, JOSE format). */
function ecdsaSign(privateKey, message) {
  const d = privateScalar(privateKey);
  const hash = sha256(message);
  const e = mod(bytesToBigInt(hash), N);
  for (;;) {
    const k = rfc6979Nonce(d, hash);
    const r = mod(scalarMult(k, [GX, GY])[0], N);
    if (r === 0n) continue;
    const s = mod(modInv(k, N) * (e + r * d), N);
    if (s === 0n) continue;
    // low-s form (accepted everywhere, required by nothing — keeps signatures canonical)
    const lowS = s > N / 2n ? N - s : s;
    return concatBytes(bigIntToBytes(r, 32), bigIntToBytes(lowS, 32));
  }
}

// ---------------------------------------------------------------- VAPID + RFC 8291

/** Origin (scheme://host[:port]) of a push endpoint URL, the VAPID `aud` claim. */
function endpointOrigin(endpoint) {
  const match = /^(https?:\/\/[^/?#]+)/i.exec(String(endpoint));
  if (!match) throw new Error('invalid push endpoint');
  return match[1].toLowerCase();
}

/**
 * Validates VAPID keys from the environment (base64url: 65-byte public, 32-byte private) and
 * checks they belong together. Returns { publicKey, privateKey } bytes or throws.
 */
function parseVapidKeys(publicKeyB64, privateKeyB64) {
  const publicKey = base64UrlDecode(publicKeyB64);
  const privateKey = base64UrlDecode(privateKeyB64);
  decodePoint(publicKey);
  const derived = publicKeyFromPrivate(privateKey);
  for (let i = 0; i < 65; i++) {
    if (derived[i] !== publicKey[i]) throw new Error('VAPID keys do not match');
  }
  return { publicKey, privateKey };
}

/** Signed VAPID JWT (ES256) for an endpoint origin. `nowSec`: Unix seconds. */
function vapidJwt(audience, subject, privateKey, nowSec, ttlSec) {
  const header = base64UrlEncode(utf8Encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = { aud: audience, exp: Math.floor(nowSec) + (ttlSec || 12 * 3600), sub: subject };
  const body = base64UrlEncode(utf8Encode(JSON.stringify(claims)));
  const signingInput = header + '.' + body;
  const signature = ecdsaSign(privateKey, utf8Encode(signingInput));
  return signingInput + '.' + base64UrlEncode(signature);
}

const RECORD_SIZE = 4096;

/**
 * Encrypts a push message for one subscription (RFC 8291 with the aes128gcm content coding).
 * `uaPublic` (65 bytes, from keys.p256dh), `authSecret` (16 bytes, keys.auth).
 * `options.asKeyPair` / `options.salt` override the random parts (tests only).
 * Returns the full request body: header (salt, rs, keyid) || ciphertext.
 */
function encryptPayload(uaPublic, authSecret, plaintext, rng, options) {
  const opts = options || {};
  decodePoint(uaPublic);
  if (authSecret.length !== 16) throw new Error('invalid auth secret');
  const asKeys = opts.asKeyPair || generateKeyPair(rng);
  const salt = opts.salt || rng(16);
  const ecdhSecret = ecdh(asKeys.privateKey, uaPublic);
  const keyInfo = concatBytes(utf8Encode('WebPush: info'), [0], uaPublic, asKeys.publicKey);
  const ikm = hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = hkdf(salt, ikm, concatBytes(utf8Encode('Content-Encoding: aes128gcm'), [0]), 16);
  const nonce = hkdf(salt, ikm, concatBytes(utf8Encode('Content-Encoding: nonce'), [0]), 12);
  // single record: plaintext || 0x02 (last-record delimiter), no extra padding
  if (plaintext.length + 1 + 16 > RECORD_SIZE) throw new Error('push payload too large');
  const ciphertext = aes128GcmEncrypt(cek, nonce, concatBytes(plaintext, [2]));
  const header = concatBytes(salt, bigIntToBytes(BigInt(RECORD_SIZE), 4), [65], asKeys.publicKey);
  return concatBytes(header, ciphertext);
}

/**
 * Builds the HTTP request that delivers `payload` (any JSON value) to a subscription.
 * subscription: { endpoint, keys: { p256dh, auth } }
 * vapid: { publicKey, privateKey (bytes), subject }
 * Returns { url, method, headers, body (byte array) }.
 */
function buildPushRequest(subscription, payload, vapid, nowMs, rng, ttlSec) {
  const uaPublic = base64UrlDecode(subscription.keys.p256dh);
  const authSecret = base64UrlDecode(subscription.keys.auth);
  const body = encryptPayload(uaPublic, authSecret, utf8Encode(JSON.stringify(payload)), rng);
  const jwt = vapidJwt(
    endpointOrigin(subscription.endpoint),
    vapid.subject,
    vapid.privateKey,
    Math.floor(nowMs / 1000),
  );
  return {
    url: subscription.endpoint,
    method: 'POST',
    headers: {
      Authorization: 'vapid t=' + jwt + ', k=' + base64UrlEncode(vapid.publicKey),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttlSec || 4 * 3600),
      Urgency: 'normal',
    },
    body,
  };
}

module.exports = {
  concatBytes,
  utf8Encode,
  base64UrlEncode,
  base64UrlDecode,
  sha256,
  hmacSha256,
  hkdf,
  aes128GcmEncrypt,
  decodePoint,
  publicKeyFromPrivate,
  generateKeyPair,
  ecdh,
  ecdsaSign,
  endpointOrigin,
  parseVapidKeys,
  vapidJwt,
  encryptPayload,
  buildPushRequest,
  RECORD_SIZE,
};
