import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Settings for running on Node (local development or a plain server). */
const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '../../..');
const serverRoot = path.resolve(here, '..');

export const config = {
  port: Number(process.env.PORT ?? 3101),
  host: process.env.HOST ?? '127.0.0.1',
  dataDir: path.resolve(serverRoot, process.env.DATA_DIR ?? './data'),
  adminEmail: process.env.ADMIN_EMAIL ?? 'admin@example.local',
  adminPassword: process.env.ADMIN_PASSWORD ?? '',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  /** Extra origins allowed to make cookie-authenticated writes (the Vite dev server). */
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5180,http://127.0.0.1:5180')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  sessionDays: 14,
  maxUploadBytes: 20 * 1024 * 1024,
  editorDist: path.join(repoRoot, 'apps/editor/dist'),
};

export const mediaDir = () => path.join(config.dataDir, 'media');
