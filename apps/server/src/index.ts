import fs from 'node:fs/promises';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { buildApp } from './app';
import { ensureAdmin } from './auth';
import { config, mediaDir } from './config';
import { randomToken } from './crypto';
import { openDb } from './db-node';
import { nodeDeps } from './node-deps';
import { localStorage } from './storage-node';

/** Node entry point: local development, or running on a plain server. */
const exists = (file: string) => fs.access(file).then(() => true, () => false);
const dbFile = path.join(config.dataDir, 'quizby.sqlite');
// Quizby was called Quiddle, and benbur before that: a database from then is moved to the new name on the first start (with its WAL files)
for (const old of ['quiddle.sqlite', 'benbur.sqlite']) {
  const oldDbFile = path.join(config.dataDir, old);
  if (!(await exists(dbFile)) && (await exists(oldDbFile))) {
    for (const suffix of ['', '-wal', '-shm']) if (await exists(oldDbFile + suffix)) await fs.rename(oldDbFile + suffix, dbFile + suffix);
  }
}
const db = await openDb(dbFile);
const deps = nodeDeps(db, localStorage(mediaDir()));

const generated = config.adminPassword ? null : randomToken(12);
if (await ensureAdmin(db, config.adminEmail, config.adminPassword || generated!)) {
  console.log(`Created first admin account: ${config.adminEmail}`);
  // Printed once, only to the local server console. Change it after first sign-in.
  if (generated) console.log(`\n  First admin password (shown once): ${generated}\n`);
}

const app = buildApp(async (c, next) => {
  c.set('db', deps.db);
  c.set('storage', deps.storage);
  c.set('config', deps.config);
  await next();
});

// Serve the built editor in production; the Vite dev server handles it during development.
const hasEditor = await fs.stat(path.join(config.editorDist, 'index.html')).then(() => true, () => false);
if (hasEditor) {
  const root = path.relative(process.cwd(), config.editorDist);
  const files = serveStatic({ root });
  const spa = serveStatic({ root, path: 'index.html' });
  app.get('*', (c, next) => (c.req.path.startsWith('/api/') ? next() : files(c, next)));
  app.get('*', (c, next) => (c.req.path.startsWith('/api/') ? next() : spa(c, next)));
}

serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => console.log(`Quizby API on http://${info.address}:${info.port}`));
