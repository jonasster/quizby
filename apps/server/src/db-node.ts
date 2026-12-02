import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { type Db, migrate } from './db';

/** Opens (and migrates) the SQLite file used when running on Node. */
export async function openDb(file: string): Promise<Db> {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)');
  await migrate({
    applied: async () => new Set((sqlite.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version)),
    apply: async (version, statements) =>
      sqlite.transaction(() => {
        for (const st of statements) sqlite.exec(st);
        sqlite.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(version);
      })(),
  });
  return drizzle(sqlite);
}
