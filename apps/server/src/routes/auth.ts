import { and, eq, ne } from 'drizzle-orm';
import type { Hono } from 'hono';
import { deleteCookie, getCookie } from 'hono/cookie';
import { z } from 'zod';
import { newId } from '@quizby/schema';
import {
  authenticate,
  clearLoginFailures,
  createSession,
  destroySession,
  hashPassword,
  loginBlockedFor,
  recordLoginFailure,
  requireAdmin,
  requireUser,
  SESSION_COOKIE,
  setSessionCookie,
  verifyPassword,
} from '../auth';
import { sha256Hex } from '../crypto';
import { sessions, users } from '../db';
import type { AppEnv } from '../env';
import { param, readJson } from '../http';

const Login = z.object({ email: z.string().email(), password: z.string().min(1).max(500) });
const Password = z.string().min(10, 'Password must be at least 10 characters').max(500);
const NewUser = z.object({
  email: z.string().email(),
  name: z.string().trim().min(1).max(120),
  password: Password,
  role: z.enum(['admin', 'author']).default('author'),
});
const ChangePassword = z.object({ current: z.string().min(1), next: Password });
const ResetPassword = z.object({ password: Password });

export function authRoutes(app: Hono<AppEnv>) {
  app.post('/api/auth/login', async (c) => {
    const { db, config } = c.var;
    const body = Login.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: 'Email and password are required' }, 400);
    const email = body.data.email.trim().toLowerCase();
    const keys = { email, ip: c.req.header('cf-connecting-ip') ?? null };
    const wait = await loginBlockedFor(db, keys);
    if (wait) {
      c.header('Retry-After', String(wait));
      return c.json({ error: `Too many failed sign-ins. Try again in ${Math.ceil(wait / 60)} minutes.` }, 429);
    }
    const user = await authenticate(db, config, email, body.data.password);
    if (!user) {
      await recordLoginFailure(db, keys);
      return c.json({ error: 'Wrong email or password' }, 401);
    }
    await clearLoginFailures(db, email);
    setSessionCookie(c, await createSession(db, config, user.id));
    return c.json({ user });
  });

  app.post('/api/auth/logout', async (c) => {
    await destroySession(c.var.db, getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  app.get('/api/auth/me', (c) => c.json({ user: c.var.user }));

  /** Change your own password; other sessions are signed out. */
  app.post('/api/auth/password', requireUser, async (c) => {
    const { db, config } = c.var;
    const me = c.var.user!;
    const body = ChangePassword.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400);
    const [row] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, me.id));
    if (!row || !(await verifyPassword(config, row.hash, body.data.current))) return c.json({ error: 'The current password is wrong' }, 403);
    await db.update(users).set({ passwordHash: await hashPassword(body.data.next) }).where(eq(users.id, me.id));
    const current = getCookie(c, SESSION_COOKIE);
    const keep = current ? await sha256Hex(current) : '';
    await db.delete(sessions).where(and(eq(sessions.userId, me.id), ne(sessions.id, keep)));
    return c.json({ ok: true });
  });

  app.get('/api/users', requireAdmin, async (c) => {
    const rows = await c.var.db.select({ id: users.id, email: users.email, name: users.name, role: users.role, createdAt: users.createdAt }).from(users);
    return c.json({ users: rows });
  });

  // Authors can list colleagues (for sharing quizzes and banks) without seeing roles.
  app.get('/api/users/directory', requireUser, async (c) => {
    return c.json({ users: await c.var.db.select({ id: users.id, email: users.email, name: users.name }).from(users) });
  });

  app.post('/api/users', requireAdmin, async (c) => {
    const { db } = c.var;
    const body = NewUser.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? 'Invalid user' }, 400);
    const email = body.data.email.toLowerCase();
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (exists) return c.json({ error: 'A user with that email already exists' }, 409);
    const id = newId();
    await db.insert(users).values({ id, email, name: body.data.name, role: body.data.role, passwordHash: await hashPassword(body.data.password), createdAt: Date.now() });
    return c.json({ user: { id, email, name: body.data.name, role: body.data.role } });
  });

  /** Admins set a new password for someone (who is then signed out everywhere). */
  app.put('/api/users/:id/password', requireAdmin, async (c) => {
    const { db } = c.var;
    const id = param(c, 'id');
    const body = ResetPassword.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400);
    const res = await db.update(users).set({ passwordHash: await hashPassword(body.data.password) }).where(eq(users.id, id)).returning({ id: users.id });
    if (!res.length) return c.json({ error: 'User not found' }, 404);
    if (id !== c.var.user!.id) await db.delete(sessions).where(eq(sessions.userId, id));
    return c.json({ ok: true });
  });
}
