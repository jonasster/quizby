import { config } from './config';
import type { Db } from './db';
import type { Deps, RuntimeConfig } from './env';
import type { StorageAdapter } from './storage';

export const nodeRuntimeConfig = (overrides: Partial<RuntimeConfig> = {}): RuntimeConfig => ({
  cookieSecure: config.cookieSecure,
  allowedOrigins: config.allowedOrigins,
  sessionDays: config.sessionDays,
  maxUploadBytes: config.maxUploadBytes,
  ...overrides,
});

export const nodeDeps = (db: Db, storage: StorageAdapter, overrides: Partial<RuntimeConfig> = {}): Deps => ({
  db,
  storage,
  config: nodeRuntimeConfig(overrides),
});
