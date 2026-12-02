import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie } from 'hono/cookie';
import { QuizValidationError } from '@quizby/schema';
import { SESSION_COOKIE, userFromToken } from './auth';
import type { AppEnv } from './env';
import { authRoutes } from './routes/auth';
import { bankRoutes } from './routes/banks';
import { bankToolRoutes } from './routes/bankTools';
import { exportRoutes } from './routes/export';
import { importRoutes } from './routes/import';
import { mediaRoutes } from './routes/media';
import { quizRoutes } from './routes/quizzes';

const JSON_LIMIT = 5 * 1024 * 1024;
/** Uploads (images, and Moodle XML with its images inside) have their own size limit, checked by the route. */
const isUpload = (method: string, path: string) => method === 'POST' && /^\/api\/banks\/[^/]+\/(media|import)$/.test(path);

/** The API. `setDeps` puts the database, storage and config on the context. */
export function buildApp(setDeps: MiddlewareHandler<AppEnv>) {
  const app = new Hono<AppEnv>();

  app.onError((err, c) => {
    if (err instanceof QuizValidationError) return c.json({ error: 'Quiz document is invalid', issues: err.issues }, 422);
    console.error(JSON.stringify({ level: 'error', message: err.message, path: c.req.path, method: c.req.method, stack: err.stack }));
    return c.json({ error: 'Something went wrong on the server' }, 500);
  });
  app.notFound((c) => c.json({ error: 'Not found' }, 404));

  app.use('*', setDeps);

  app.use('/api/*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'same-origin');
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  // CSRF defence for cookie-authenticated writes: require same-origin requests.
  app.use('/api/*', async (c, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return next();
    const origin = c.req.header('origin');
    if (origin) {
      const host = c.req.header('host') ?? new URL(c.req.url).host;
      let originHost = '';
      try {
        originHost = new URL(origin).host;
      } catch {
        /* invalid origin */
      }
      if (originHost !== host && !c.var.config.allowedOrigins.includes(origin)) return c.json({ error: 'Cross-origin request blocked' }, 403);
    }
    return next();
  });

  const jsonLimit = bodyLimit({ maxSize: JSON_LIMIT, onError: (c) => c.json({ error: 'Request is too large' }, 413) });
  app.use('/api/*', (c, next) => (isUpload(c.req.method, c.req.path) ? next() : jsonLimit(c, next)));

  app.use('/api/*', async (c, next) => {
    c.set('user', await userFromToken(c.var.db, getCookie(c, SESSION_COOKIE)));
    await next();
  });

  app.get('/api/health', (c) => c.json({ ok: true }));
  authRoutes(app);
  exportRoutes(app);
  quizRoutes(app);
  bankRoutes(app);
  bankToolRoutes(app);
  importRoutes(app);
  mediaRoutes(app);
  return app;
}
