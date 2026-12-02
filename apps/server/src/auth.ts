import { and, eq, gt } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { setCookie } from 'hono/cookie';
import { newId } from '@quizby/schema';
import { hashPassword, isPbkdf2, randomToken, sha256Hex, verifyPbkdf2 } from './crypto';
import { type Db, loginAttempts, sessions, users } from './db';
import type { AppEnv, RuntimeConfig, SessionUser } from './env';

export type { SessionUser } from './env';
export { hashPassword } from './crypto';

export const SESSION_COOKIE = 'quizby_session';

/** Checks a password against a stored hash; old Argon2 hashes are checked by the Node entry point. */
export async function verifyPassword(cfg: RuntimeConfig, stored: string, password: string): Promise<boolean> {
  if (isPbkdf2(stored)) return verifyPbkdf2(stored, password);
  return cfg.verifyLegacyPassword ? cfg.verifyLegacyPassword(stored, password) : false;
}

const DUMMY_HASH = 'pbkdf2$sha256$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** Auth provider seam: the PoC uses local accounts; Entra ID SSO can replace this later. */
export async function authenticate(db: Db, cfg: RuntimeConfig, email: string, password: string): Promise<SessionUser | null> {
  const [u] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase()));
  if (!u) {
    await verifyPbkdf2(DUMMY_HASH, password); // keep timing similar for unknown emails
    return null;
  }
  if (!(await verifyPassword(cfg, u.passwordHash, password))) return null;
  // Move old hashes to PBKDF2 so they also work on Cloudflare.
  if (!isPbkdf2(u.passwordHash)) await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, u.id));
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

export async function createSession(db: Db, cfg: RuntimeConfig, userId: string): Promise<string> {
  const token = randomToken(32);
  await db.insert(sessions).values({ id: await sha256Hex(token), userId, expiresAt: Date.now() + cfg.sessionDays * 86400_000 });
  return token;
}

export async function destroySession(db: Db, token: string | undefined) {
  if (token) await db.delete(sessions).where(eq(sessions.id, await sha256Hex(token)));
}

export async function userFromToken(db: Db, token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  const [row] = await db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, await sha256Hex(token)), gt(sessions.expiresAt, Date.now())));
  return row ?? null;
}

export function setSessionCookie(c: Context<AppEnv>, token: string) {
  const cfg = c.var.config;
  setCookie(c, SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'Lax', secure: cfg.cookieSecure, maxAge: cfg.sessionDays * 86400 });
}

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.var.user) return c.json({ error: 'Not signed in' }, 401);
  await next();
};

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.var.user) return c.json({ error: 'Not signed in' }, 401);
  if (c.var.user.role !== 'admin') return c.json({ error: 'Admins only' }, 403);
  await next();
};

/** Creates the first admin when the database is empty. */
export async function ensureAdmin(db: Db, email: string, password: string): Promise<boolean> {
  const existing = await db.select({ id: users.id }).from(users).limit(1);
  if (existing.length) return false;
  await db.insert(users).values({ id: newId(), email: email.toLowerCase(), name: 'Administrator', passwordHash: await hashPassword(password), role: 'admin', createdAt: Date.now() });
  return true;
}

// ---------- Sign-in throttling ----------
const WINDOW_MS = 15 * 60_000;
const LIMITS = { email: 10, ip: 30 };

/** Seconds to wait if this email or address has failed too often, else 0. */
export async function loginBlockedFor(db: Db, keys: { email: string; ip: string | null }): Promise<number> {
  const now = Date.now();
  let wait = 0;
  for (const [kind, key] of [['email', `email:${keys.email}`], ['ip', keys.ip ? `ip:${keys.ip}` : null]] as const) {
    if (!key) continue;
    const [row] = await db.select().from(loginAttempts).where(eq(loginAttempts.key, key));
    if (row && now - row.firstAt < WINDOW_MS && row.failures >= LIMITS[kind]) wait = Math.max(wait, Math.ceil((row.firstAt + WINDOW_MS - now) / 1000));
  }
  return wait;
}

export async function recordLoginFailure(db: Db, keys: { email: string; ip: string | null }) {
  const now = Date.now();
  for (const key of [`email:${keys.email}`, keys.ip ? `ip:${keys.ip}` : null]) {
    if (!key) continue;
    const [row] = await db.select().from(loginAttempts).where(eq(loginAttempts.key, key));
    if (!row || now - row.firstAt >= WINDOW_MS) {
      await db.insert(loginAttempts).values({ key, failures: 1, firstAt: now }).onConflictDoUpdate({ target: loginAttempts.key, set: { failures: 1, firstAt: now } });
    } else {
      await db.update(loginAttempts).set({ failures: row.failures + 1 }).where(eq(loginAttempts.key, key));
    }
  }
}

export async function clearLoginFailures(db: Db, email: string) {
  await db.delete(loginAttempts).where(eq(loginAttempts.key, `email:${email}`));
}
