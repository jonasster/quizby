import type { Context, Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { newId } from '@quizby/schema';
import { bankFor } from '../access';
import { requireUser } from '../auth';
import { categories, media } from '../db';
import type { AppEnv } from '../env';
import { param } from '../http';

/** Images questions can show. SVG is left out: it can carry scripts. */
export const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

/** First bytes of each image type, so the declared type has to match the file. */
export function sniff(head: Uint8Array): string | null {
  const b = (i: number) => head[i];
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return 'image/png';
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'image/jpeg';
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46) return 'image/gif';
  if (b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return 'image/webp';
  return null;
}

/** Moodle file names: keep letters, digits, dots, dashes and underscores. */
export const safeName = (name: string, ext: string) => {
  const base = name.replace(/\.[^.]*$/, '').normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'image';
  return `${base}.${ext}`;
};

export function mediaRoutes(app: Hono<AppEnv>) {
  app.use('/api/banks/:id/media', requireUser);
  app.use('/api/categories/:id/media', requireUser);
  app.use('/api/media/*', requireUser);

  /** Upload an image as the raw request body; the file name comes in X-Filename. */
  const store = async (c: Context<AppEnv>, bankId: string | undefined) => {
    const { db, storage, config } = c.var;
    const bank = bankId ? await bankFor(db, c.var.user!, bankId) : null;
    if (!bank) return c.json({ error: 'Bank not found' }, 404);
    const data = new Uint8Array(await c.req.arrayBuffer());
    if (!data.length) return c.json({ error: 'The file is empty' }, 400);
    if (data.length > config.maxUploadBytes) return c.json({ error: 'The file is too large' }, 413);
    const mime = sniff(data.subarray(0, 16));
    if (!mime || !IMAGE_TYPES[mime]) return c.json({ error: 'Only PNG, JPEG, GIF and WebP images can be uploaded' }, 415);
    const id = newId();
    const filename = safeName(decodeURIComponent(c.req.header('x-filename') ?? 'image'), IMAGE_TYPES[mime]);
    const storageKey = `media/${bank.id}/${id}`;
    await storage.put(storageKey, data, { size: data.length, contentType: mime });
    await db.insert(media).values({ id, bankId: bank.id, ownerId: c.var.user!.id, filename, mime, size: data.length, storageKey, createdAt: Date.now() });
    return c.json({ media: { id, filename, mime, size: data.length } }, 201);
  };
  app.post('/api/banks/:id/media', (c) => store(c, param(c, 'id')));
  /** The same, into the bank of a question's category (what a question card knows). */
  app.post('/api/categories/:id/media', async (c) => {
    const [cat] = await c.var.db.select().from(categories).where(eq(categories.id, param(c, 'id')));
    return store(c, cat?.bankId);
  });

  app.get('/api/media/:id', async (c) => {
    const { db, storage } = c.var;
    const [m] = await db.select().from(media).where(eq(media.id, param(c, 'id')));
    if (!m || !(await bankFor(db, c.var.user!, m.bankId))) return c.json({ error: 'File not found' }, 404);
    const obj = await storage.get(m.storageKey);
    if (!obj) return c.json({ error: 'File not found' }, 404);
    return new Response(obj.body, {
      headers: { 'Content-Type': m.mime, 'Content-Length': String(obj.size), 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' },
    });
  });
}
