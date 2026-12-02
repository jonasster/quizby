import type { Hono } from 'hono';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { newId, QuestionContent, QuestionInput } from '@quizby/schema';
import { bankFor } from '../access';
import { requireUser } from '../auth';
import { banks, categories, type Db, questionEntries, questionVersions } from '../db';
import type { AppEnv, SessionUser } from '../env';
import { param, readJson } from '../http';

const NewBank = z.object({ name: z.string().trim().min(1).max(255) });
const NewCategory = z.object({ name: z.string().trim().min(1).max(255), parentId: z.string().nullable().default(null) });
const NewQuestion = QuestionInput.extend({ id: z.string().regex(/^[a-z][a-z0-9]{7,31}$/).optional() });
const NewVersion = QuestionInput.omit({ categoryId: true }).extend({ categoryId: z.string().optional() });

/** The bank a category belongs to, if the user may use it. */
async function categoryFor(db: Db, user: SessionUser, categoryId: string) {
  const [cat] = await db.select().from(categories).where(eq(categories.id, categoryId));
  if (!cat) return null;
  return (await bankFor(db, user, cat.bankId)) ? cat : null;
}

/** Latest version of each entry, for listings. */
export async function latestVersions(db: Db, entryIds: string[]) {
  if (!entryIds.length) return new Map<string, typeof questionVersions.$inferSelect>();
  const rows = await db.select().from(questionVersions).where(inArray(questionVersions.entryId, entryIds)).orderBy(desc(questionVersions.version));
  const out = new Map<string, typeof questionVersions.$inferSelect>();
  for (const r of rows) if (!out.has(r.entryId)) out.set(r.entryId, r);
  return out;
}

async function idnumberTaken(db: Db, categoryId: string, idnumber: string | null, exceptEntry?: string) {
  if (!idnumber) return false;
  const rows = await db.select({ id: questionEntries.id }).from(questionEntries)
    .where(and(eq(questionEntries.categoryId, categoryId), eq(questionEntries.idnumber, idnumber), isNull(questionEntries.deletedAt)));
  return rows.some((r) => r.id !== exceptEntry);
}

export function bankRoutes(app: Hono<AppEnv>) {
  for (const p of ['/api/banks', '/api/banks/*', '/api/categories/*', '/api/questions', '/api/questions/*']) app.use(p, requireUser);

  app.post('/api/banks', async (c) => {
    const body = NewBank.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: 'A bank needs a name' }, 400);
    const id = newId();
    await c.var.db.insert(banks).values({ id, kind: 'shared', name: body.data.name, quizId: null, ownerId: c.var.user!.id, createdAt: Date.now() });
    await c.var.db.insert(categories).values({ id: newId(), bankId: id, parentId: null, name: `Default for ${body.data.name}`, sortOrder: 0 });
    return c.json({ bank: { id, name: body.data.name, kind: 'shared' } }, 201);
  });

  app.get('/api/banks/:id/categories', async (c) => {
    const bank = await bankFor(c.var.db, c.var.user!, param(c, 'id'));
    if (!bank) return c.json({ error: 'Bank not found' }, 404);
    const rows = await c.var.db.select().from(categories).where(eq(categories.bankId, bank.id)).orderBy(asc(categories.sortOrder));
    return c.json({ categories: rows });
  });

  app.post('/api/banks/:id/categories', async (c) => {
    const { db } = c.var;
    const bank = await bankFor(db, c.var.user!, param(c, 'id'));
    if (!bank) return c.json({ error: 'Bank not found' }, 404);
    const body = NewCategory.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: 'A category needs a name' }, 400);
    if (body.data.parentId) {
      const [parent] = await db.select().from(categories).where(and(eq(categories.id, body.data.parentId), eq(categories.bankId, bank.id)));
      if (!parent) return c.json({ error: 'The parent category is not in this bank' }, 400);
    }
    const siblings = await db.select({ id: categories.id }).from(categories).where(eq(categories.bankId, bank.id));
    const id = newId();
    await db.insert(categories).values({ id, bankId: bank.id, parentId: body.data.parentId, name: body.data.name, sortOrder: siblings.length });
    return c.json({ category: { id, bankId: bank.id, parentId: body.data.parentId, name: body.data.name } }, 201);
  });

  app.post('/api/questions', async (c) => {
    const { db } = c.var;
    const me = c.var.user!;
    const body = NewQuestion.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: 'Invalid question', issues: body.error.issues }, 400);
    const cat = await categoryFor(db, me, body.data.categoryId);
    if (!cat) return c.json({ error: 'Category not found' }, 404);
    if (await idnumberTaken(db, cat.id, body.data.idnumber)) return c.json({ error: 'Another question in this category has that ID number' }, 409);
    const now = Date.now();
    const entryId = body.data.id ?? newId();
    if (body.data.id) {
      const [taken] = await db.select({ id: questionEntries.id }).from(questionEntries).where(eq(questionEntries.id, entryId));
      if (taken) return c.json({ error: 'That question id is taken' }, 409);
    }
    await db.insert(questionEntries).values({ id: entryId, categoryId: cat.id, idnumber: body.data.idnumber, tags: JSON.stringify(body.data.tags), createdBy: me.id, createdAt: now });
    await db.insert(questionVersions).values({ id: newId(), entryId, version: 1, status: body.data.status, content: JSON.stringify(body.data.content), createdBy: me.id, createdAt: now });
    return c.json({ question: { id: entryId, version: 1 } }, 201);
  });

  app.get('/api/questions/:id', async (c) => {
    const { db } = c.var;
    const [entry] = await db.select().from(questionEntries).where(and(eq(questionEntries.id, param(c, 'id')), isNull(questionEntries.deletedAt)));
    if (!entry || !(await categoryFor(db, c.var.user!, entry.categoryId))) return c.json({ error: 'Question not found' }, 404);
    const versions = await db.select().from(questionVersions).where(eq(questionVersions.entryId, entry.id)).orderBy(desc(questionVersions.version));
    return c.json({
      question: { id: entry.id, categoryId: entry.categoryId, idnumber: entry.idnumber, tags: JSON.parse(entry.tags) },
      versions: versions.map((v) => ({ version: v.version, status: v.status, createdAt: v.createdAt, content: QuestionContent.parse(JSON.parse(v.content)) })),
    });
  });

  /**
   * Saving a question. A version that has not been exported yet is changed in place; once a version has
   * gone to Moodle, saving makes a new one (quizzes following "latest" get it on their next export).
   */
  app.put('/api/questions/:id', async (c) => {
    const { db } = c.var;
    const me = c.var.user!;
    const [entry] = await db.select().from(questionEntries).where(and(eq(questionEntries.id, param(c, 'id')), isNull(questionEntries.deletedAt)));
    if (!entry || !(await categoryFor(db, me, entry.categoryId))) return c.json({ error: 'Question not found' }, 404);
    const body = NewVersion.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: 'Invalid question', issues: body.error.issues }, 400);
    const categoryId = body.data.categoryId ?? entry.categoryId;
    if (categoryId !== entry.categoryId && !(await categoryFor(db, me, categoryId))) return c.json({ error: 'Category not found' }, 404);
    if (await idnumberTaken(db, categoryId, body.data.idnumber, entry.id)) return c.json({ error: 'Another question in this category has that ID number' }, 409);
    const latest = (await latestVersions(db, [entry.id])).get(entry.id)!;
    const now = Date.now();
    await db.update(questionEntries).set({ categoryId, idnumber: body.data.idnumber, tags: JSON.stringify(body.data.tags) }).where(eq(questionEntries.id, entry.id));
    const content = JSON.stringify(body.data.content);
    if (!latest.exportedAt) {
      await db.update(questionVersions).set({ status: body.data.status, content, updatedAt: now }).where(eq(questionVersions.id, latest.id));
      return c.json({ question: { id: entry.id, version: latest.version } });
    }
    if (latest.content === content && latest.status === body.data.status) return c.json({ question: { id: entry.id, version: latest.version } });
    const version = latest.version + 1;
    await db.insert(questionVersions).values({ id: newId(), entryId: entry.id, version, status: body.data.status, content, createdBy: me.id, createdAt: now });
    return c.json({ question: { id: entry.id, version } });
  });
}
