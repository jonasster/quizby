import type { Db } from './db';
import type { StorageAdapter } from './storage';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'author';
}

export interface RuntimeConfig {
  cookieSecure: boolean;
  /** extra origins allowed to make cookie-authenticated writes (the Vite dev server) */
  allowedOrigins: string[];
  sessionDays: number;
  maxUploadBytes: number;
  /** verifies password hashes in other formats; Quizby only writes PBKDF2 */
  verifyLegacyPassword?: (hash: string, password: string) => Promise<boolean>;
}

/** Everything a request handler needs, set by the entry point. */
export interface Deps {
  db: Db;
  storage: StorageAdapter;
  config: RuntimeConfig;
}

export type AppEnv = {
  Variables: Deps & { user: SessionUser | null };
};
