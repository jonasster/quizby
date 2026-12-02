import { drizzle } from 'drizzle-orm/d1';
import { buildApp } from './app';
import { ensureAdmin } from './auth';
import { migrate } from './db';
import type { RuntimeConfig } from './env';
import { r2Storage } from './storage-r2';

/**
 * Cloudflare Workers entry point: D1 for the database, R2 for media, and the built editor as
 * static assets (requests outside /api/* never reach this code).
 */

/** Migrations and the first admin run once per isolate, on the first request. */
let ready: Promise<void> | null = null;
function prepare(env: Env): Promise<void> {
  ready ??= (async () => {
    await env.DB.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)');
    await migrate({
      applied: async () => new Set((await env.DB.prepare('SELECT version FROM schema_migrations').all<{ version: number }>()).results.map((r) => r.version)),
      apply: async (version, statements) => {
        await env.DB.batch([...statements.map((s) => env.DB.prepare(s)), env.DB.prepare('INSERT INTO schema_migrations (version) VALUES (?)').bind(version)]);
      },
    });
    if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
      if (await ensureAdmin(drizzle(env.DB), env.ADMIN_EMAIL, env.ADMIN_PASSWORD)) console.log(JSON.stringify({ level: 'info', message: 'Created first admin account' }));
    }
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

const runtimeConfig: RuntimeConfig = {
  cookieSecure: true,
  allowedOrigins: [],
  sessionDays: 14,
  maxUploadBytes: 20 * 1024 * 1024,
};

const app = buildApp(async (c, next) => {
  const env = c.env as Env;
  await prepare(env);
  c.set('db', drizzle(env.DB));
  c.set('storage', r2Storage(env.MEDIA));
  c.set('config', runtimeConfig);
  await next();
});

export default app;
