import type { Hono } from 'hono';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { flattenSlots, newId, newQuiz, parseQuiz } from '@quizby/schema';
import { quizFor } from '../access';
import { requireUser } from '../auth';
import { banks, categories, questionEntries, quizzes } from '../db';
import { latestVersions } from './banks';
import type { AppEnv } from '../env';
import { param, readJson } from '../http';

const Create = z.object({ title: z.string().trim().min(1).max(255) });
const Save = z.object({ title: z.string().trim().min(1).max(255).optional(), doc: z.unknown(), revision: z.number().int() });

export function quizRoutes(app: Hono<AppEnv>) {
  app.use('/api/quizzes/*', requireUser);
  app.use('/api/quizzes', requireUser);

  /** Your quizzes, newest first (admins see everyone's). */
  app.get('/api/quizzes', async (c) => {
    const me = c.var.user!;
    const rows = await c.var.db
      .select({ id: quizzes.id, title: quizzes.title, doc: quizzes.doc, updatedAt: quizzes.updatedAt, ownerId: quizzes.ownerId })
      .from(quizzes)
      .where(and(isNull(quizzes.deletedAt), me.role === 'admin' ? undefined : eq(quizzes.ownerId, me.id)))
      .orderBy(desc(quizzes.updatedAt));
    return c.json({
      quizzes: rows.map((r) => {
        const doc = parseQuiz(JSON.parse(r.doc));
        const slots = flattenSlots(doc);
        return {
          id: r.id, title: r.title, updatedAt: r.updatedAt, ownerId: r.ownerId,
          slots: slots.length, pages: slots.length ? slots[slots.length - 1].page : 0, maxGrade: doc.settings.maxGrade,
        };
      }),
    });
  });

  /** A new quiz gets its own question bank with a default category, as in Moodle 5. */
  app.post('/api/quizzes', async (c) => {
    const { db } = c.var;
    const me = c.var.user!;
    const body = Create.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: 'A quiz needs a title' }, 400);
    const now = Date.now();
    const id = newId();
    const bankId = newId();
    await db.insert(quizzes).values({ id, title: body.data.title, ownerId: me.id, doc: JSON.stringify(newQuiz()), revision: 1, createdAt: now, updatedAt: now });
    await db.insert(banks).values({ id: bankId, kind: 'quiz', name: body.data.title, quizId: id, ownerId: me.id, createdAt: now });
    await db.insert(categories).values({ id: newId(), bankId, parentId: null, name: `Default for ${body.data.title}`, sortOrder: 0 });
    return c.json({ quiz: { id, title: body.data.title, revision: 1 } }, 201);
  });

  app.get('/api/quizzes/:id', async (c) => {
    const { db } = c.var;
    const q = await quizFor(db, c.var.user!, param(c, 'id'));
    if (!q) return c.json({ error: 'Quiz not found' }, 404);
    const [bank] = await db.select().from(banks).where(and(eq(banks.kind, 'quiz'), eq(banks.quizId, q.id)));
    const doc = parseQuiz(JSON.parse(q.doc));
    // Questions the slots use, from any bank (a quiz can reuse questions from shared banks and other quizzes).
    const ids = [...new Set(flattenSlots(doc).flatMap(({ slot }) => (slot.kind === 'question' ? [slot.entryId] : [])))];
    const entries = ids.length ? await db.select().from(questionEntries).where(inArray(questionEntries.id, ids)) : [];
    const latest = await latestVersions(db, entries.map((e) => e.id));
    const cats = entries.length ? await db.select({ id: categories.id, bankId: categories.bankId }).from(categories).where(inArray(categories.id, [...new Set(entries.map((e) => e.categoryId))])) : [];
    const bankOf = new Map(cats.map((x) => [x.id, x.bankId]));
    const questions = entries.filter((e) => !e.deletedAt && latest.has(e.id)).map((e) => {
      const v = latest.get(e.id)!;
      return { id: e.id, categoryId: e.categoryId, bankId: bankOf.get(e.categoryId), idnumber: e.idnumber, tags: JSON.parse(e.tags), version: v.version, status: v.status, content: JSON.parse(v.content) };
    });
    return c.json({ quiz: { id: q.id, title: q.title, doc, revision: q.revision, updatedAt: q.updatedAt }, bank, questions });
  });

  /**
   * Autosave. The client sends the revision it started from; a newer one on the server means someone
   * (or another tab) saved in between, and the save is refused rather than overwriting their work.
   */
  app.put('/api/quizzes/:id', async (c) => {
    const { db } = c.var;
    const q = await quizFor(db, c.var.user!, param(c, 'id'));
    if (!q) return c.json({ error: 'Quiz not found' }, 404);
    const body = Save.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: 'Invalid save' }, 400);
    const doc = parseQuiz(body.data.doc);
    const res = await db
      .update(quizzes)
      .set({ doc: JSON.stringify(doc), title: body.data.title ?? q.title, revision: q.revision + 1, updatedAt: Date.now() })
      .where(and(eq(quizzes.id, q.id), eq(quizzes.revision, body.data.revision)))
      .returning({ revision: quizzes.revision });
    if (!res.length) return c.json({ error: 'The quiz was changed somewhere else', revision: q.revision }, 409);
    if (body.data.title && body.data.title !== q.title) {
      await db.update(banks).set({ name: body.data.title }).where(and(eq(banks.kind, 'quiz'), eq(banks.quizId, q.id)));
    }
    return c.json({ revision: res[0].revision });
  });

  /** Deleting hides the quiz; its bank stays so nothing that points at its questions breaks. */
  app.delete('/api/quizzes/:id', async (c) => {
    const { db } = c.var;
    const q = await quizFor(db, c.var.user!, param(c, 'id'));
    if (!q) return c.json({ error: 'Quiz not found' }, 404);
    await db.update(quizzes).set({ deletedAt: Date.now() }).where(eq(quizzes.id, q.id));
    return c.json({ ok: true });
  });

  /** Banks a quiz can draw on: its own and your shared ones. */
  app.get('/api/quizzes/:id/banks', async (c) => {
    const { db } = c.var;
    const me = c.var.user!;
    const q = await quizFor(db, me, param(c, 'id'));
    if (!q) return c.json({ error: 'Quiz not found' }, 404);
    const rows = await db.select().from(banks).where(or(and(eq(banks.kind, 'quiz'), eq(banks.quizId, q.id)), and(eq(banks.kind, 'shared'), eq(banks.ownerId, q.ownerId))));
    return c.json({ banks: rows });
  });
}
