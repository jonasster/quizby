import { integer, sqliteTable, text, type BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

// ---------- accounts (as in SCOmposer) ----------

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['admin', 'author'] }).notNull(),
  createdAt: integer('created_at').notNull(),
});

export const sessions = sqliteTable('sessions', {
  /** sha256 of the cookie token, so a leaked database does not leak live sessions */
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

/** Failed sign-ins per email and per IP address, to slow down password guessing. */
export const loginAttempts = sqliteTable('login_attempts', {
  key: text('key').primaryKey(),
  failures: integer('failures').notNull(),
  firstAt: integer('first_at').notNull(),
});

// ---------- quizzes and question banks (Moodle's concepts) ----------

/** A quiz: settings and structure as one JSON document (QuizDoc). Slots point at question entries. */
export const quizzes = sqliteTable('quizzes', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  ownerId: text('owner_id').notNull(),
  doc: text('doc').notNull(),
  revision: integer('revision').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  deletedAt: integer('deleted_at'),
});

/** Every quiz has its own bank (kind 'quiz'); shared banks (kind 'shared') serve several quizzes. */
export const banks = sqliteTable('banks', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['quiz', 'shared'] }).notNull(),
  name: text('name').notNull(),
  quizId: text('quiz_id'),
  ownerId: text('owner_id').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  bankId: text('bank_id').notNull(),
  parentId: text('parent_id'),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull(),
});

/** A question as the bank knows it; its content lives in versions. */
export const questionEntries = sqliteTable('question_entries', {
  id: text('id').primaryKey(),
  categoryId: text('category_id').notNull(),
  /** Moodle's ID number; unique within a category when set */
  idnumber: text('idnumber'),
  /** JSON array of tag names */
  tags: text('tags').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: integer('created_at').notNull(),
  deletedAt: integer('deleted_at'),
});

export const questionVersions = sqliteTable('question_versions', {
  id: text('id').primaryKey(),
  entryId: text('entry_id').notNull(),
  version: integer('version').notNull(),
  status: text('status', { enum: ['ready', 'draft'] }).notNull(),
  /** JSON QuestionContent */
  content: text('content').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at'),
  /**
   * Set when a version first leaves Quizby in an export. Until then edits change the version in place,
   * so typing does not make a version per keystroke; after it, the next edit makes a new version,
   * as Moodle does when a used question is changed.
   */
  exportedAt: integer('exported_at'),
});

/** Uploaded files (images for now), kept with the bank whose questions use them. */
export const media = sqliteTable('media', {
  id: text('id').primaryKey(),
  bankId: text('bank_id').notNull(),
  ownerId: text('owner_id').notNull(),
  filename: text('filename').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  storageKey: text('storage_key').notNull(),
  alt: text('alt').notNull().default(''),
  createdAt: integer('created_at').notNull(),
});

/**
 * Each .mbz download: what the quiz looked like then (settings, layout, question versions). A restore always
 * makes a new quiz in Moodle, so this is how Quizby can say what changed since the copy that's in Moodle.
 */
export const quizExports = sqliteTable('quiz_exports', {
  id: text('id').primaryKey(),
  quizId: text('quiz_id').notNull(),
  userId: text('user_id').notNull(),
  /** JSON: { title, doc, versions: { [entryId]: version }, names: { [entryId]: name } } */
  snapshot: text('snapshot').notNull(),
  createdAt: integer('created_at').notNull(),
});

// Plain SQL migrations kept in step with the tables above.
const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
     id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
     password_hash TEXT NOT NULL, role TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, failures INTEGER NOT NULL, first_at INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS quizzes (
     id TEXT PRIMARY KEY, title TEXT NOT NULL, owner_id TEXT NOT NULL, doc TEXT NOT NULL, revision INTEGER NOT NULL,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
   CREATE TABLE IF NOT EXISTS banks (
     id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, quiz_id TEXT, owner_id TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS categories (
     id TEXT PRIMARY KEY, bank_id TEXT NOT NULL, parent_id TEXT, name TEXT NOT NULL, sort_order INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS question_entries (
     id TEXT PRIMARY KEY, category_id TEXT NOT NULL, idnumber TEXT, tags TEXT NOT NULL,
     created_by TEXT NOT NULL, created_at INTEGER NOT NULL, deleted_at INTEGER);
   CREATE TABLE IF NOT EXISTS question_versions (
     id TEXT PRIMARY KEY, entry_id TEXT NOT NULL, version INTEGER NOT NULL, status TEXT NOT NULL, content TEXT NOT NULL,
     created_by TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (entry_id, version));
   CREATE TABLE IF NOT EXISTS media (
     id TEXT PRIMARY KEY, bank_id TEXT NOT NULL, owner_id TEXT NOT NULL, filename TEXT NOT NULL, mime TEXT NOT NULL,
     size INTEGER NOT NULL, storage_key TEXT NOT NULL, alt TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS idx_quizzes_owner ON quizzes(owner_id);
   CREATE INDEX IF NOT EXISTS idx_banks_quiz ON banks(quiz_id);
   CREATE INDEX IF NOT EXISTS idx_categories_bank ON categories(bank_id);
   CREATE INDEX IF NOT EXISTS idx_entries_category ON question_entries(category_id);
   CREATE INDEX IF NOT EXISTS idx_versions_entry ON question_versions(entry_id);`,
  `ALTER TABLE question_versions ADD COLUMN updated_at INTEGER;
   ALTER TABLE question_versions ADD COLUMN exported_at INTEGER;`,
  `CREATE TABLE IF NOT EXISTS quiz_exports (
     id TEXT PRIMARY KEY, quiz_id TEXT NOT NULL, user_id TEXT NOT NULL, snapshot TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS idx_quiz_exports_quiz ON quiz_exports(quiz_id, created_at);`,
];

/** The database, as better-sqlite3 (Node) or D1 (Cloudflare, later). Every query is awaited, so both work. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = BaseSQLiteDatabase<'sync' | 'async', any>;

export interface MigrationRunner {
  applied(): Promise<Set<number>>;
  /** runs the statements and records the version, atomically */
  apply(version: number, statements: string[]): Promise<void>;
}

export const splitSql = (sql: string) => sql.split(';').map((s) => s.trim()).filter(Boolean);

export async function migrate(runner: MigrationRunner) {
  const applied = await runner.applied();
  for (let i = 0; i < MIGRATIONS.length; i++) {
    if (applied.has(i + 1)) continue;
    try {
      await runner.apply(i + 1, splitSql(MIGRATIONS[i]));
    } catch (e) {
      if (!(await runner.applied()).has(i + 1)) throw e;
    }
  }
}
