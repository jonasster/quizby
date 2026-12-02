/**
 * Web Crypto helpers that run the same on Node and on Cloudflare Workers.
 */

const enc = new TextEncoder();

export function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** A random, URL-safe token with `bytes` bytes of entropy. */
export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Hex(s: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Workers allow at most 100 000 PBKDF2 iterations. */
const ITERATIONS = 100_000;

async function pbkdf2(password: string, salt: BufferSource, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

/** Stored as `pbkdf2$sha256$<iterations>$<salt>$<hash>`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, ITERATIONS);
  return `pbkdf2$sha256$${ITERATIONS}$${base64url(salt)}$${base64url(hash)}`;
}

/** Compares without leaking where the first difference is. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function verifyPbkdf2(stored: string, password: string): Promise<boolean> {
  const [scheme, algo, iter, salt, hash] = stored.split('$');
  if (scheme !== 'pbkdf2' || algo !== 'sha256' || !iter || !salt || !hash) return false;
  const actual = await pbkdf2(password, fromBase64url(salt), Number(iter));
  return sameBytes(actual, fromBase64url(hash));
}

export const isPbkdf2 = (stored: string) => stored.startsWith('pbkdf2$');
