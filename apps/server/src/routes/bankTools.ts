import type { Hono } from 'hono';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { QuestionContent, QuestionStatus, backgroundOf } from '@quizby/schema';
import { buildMoodleXml, type ExportBundle, type ExportCategory, type ExportQuestion } from '@quizby/moodle';
import { bankFor } from '../access';
import { banks, categories, type Db, media, questionEntries, questionVersions, quizzes } from '../db';
import type { AppEnv, SessionUser } from '../env';
import { param, readJson } from '../http';
import { usage } from '../usage';
import { latestVersions } from './banks';

/**
 * The question bank as a teacher works with it: every bank they can use, questions with where they're
 * used, bulk changes, safe deletes, the pool a random slot draws from, and Moodle XML of a bank or category.
 */

const Bulk = z.object({
  ids: z.array(z.string()).min(1).max(500),
  categoryId: z.string().optional(),
  addTags: z.array(z.string().trim().min(1).max(50)).default([]),
  removeTags: z.array(z.string()).default([]),
  status: QuestionStatus.optional(),
});
const CategoryPatch = z.object({ name: z.string().trim().min(1).max(255).optional(), parentId: z.string().nullable().optional() });

/** Category ids under (and including) a category, in one bank. */
async function subtree(db: Db, root: { id: string; bankId: string }, withSub: boolean) {
  if (!withSub) return [root.id];
  const all = await db.select({ id: categories.id, parentId: categories.parentId }).from(categories).where(eq(categories.bankId, root.bankId));
  const out = [root.id];
  for (let i = 0; i < out.length; i++) out.push(...all.filter((c) => c.parentId === out[i]).map((c) => c.id));
  return out;
}

async function categoryFor(db: Db, user: SessionUser, id: string) {
  const [cat] = await db.select().from(categories).where(eq(categories.id, id));
  if (!cat) return null;
  const bank = await bankFor(db, user, cat.bankId);
  return bank ? { cat, bank } : null;
}

export function bankToolRoutes(app: Hono<AppEnv>) {
  /** Every bank you can use: your shared banks and the banks of your quizzes, with question counts. */
  app.get('/api/banks', async (c) => {
    const { db } = c.var;
    const me = c.var.user!;
    const rows = await db.select().from(banks);
    const quizRows = await db.select({ id: quizzes.id, title: quizzes.title, ownerId: quizzes.ownerId, deletedAt: quizzes.deletedAt }).from(quizzes);
    const quizById = new Map(quizRows.map((q) => [q.id, q]));
    const mine = rows.filter((b) => {
      if (b.kind === 'shared') return me.role === 'admin' || b.ownerId === me.id;
      const q = b.quizId ? quizById.get(b.quizId) : undefined;
      return !!q && !q.deletedAt && (me.role === 'admin' || q.ownerId === me.id);
    });
    const cats = mine.length ? await db.select({ id: categories.id, bankId: categories.bankId }).from(categories).where(inArray(categories.bankId, mine.map((b) => b.id))) : [];
    const entries = cats.length ? await db.select({ categoryId: questionEntries.categoryId }).from(questionEntries)
      .where(and(inArray(questionEntries.categoryId, cats.map((x) => x.id)), isNull(questionEntries.deletedAt))) : [];
    const bankOfCat = new Map(cats.map((x) => [x.id, x.bankId]));
    const counts = new Map<string, number>();
    for (const e of entries) counts.set(bankOfCat.get(e.categoryId)!, (counts.get(bankOfCat.get(e.categoryId)!) ?? 0) + 1);
    return c.json({
      banks: mine
        .map((b) => ({ ...b, quizTitle: b.quizId ? quizById.get(b.quizId)?.title ?? null : null, questions: counts.get(b.id) ?? 0 }))
        .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'shared' ? -1 : 1)),
    });
  });

  /** Questions in a bank, each with its latest version and the quizzes that use it. */
  app.get('/api/banks/:id/questions', async (c) => {
    const { db } = c.var;
    const bank = await bankFor(db, c.var.user!, param(c, 'id'));
    if (!bank) return c.json({ error: 'Bank not found' }, 404);
    const cats = await db.select({ id: categories.id }).from(categories).where(eq(categories.bankId, bank.id));
    if (!cats.length) return c.json({ questions: [] });
    const entries = await db.select().from(questionEntries)
      .where(and(inArray(questionEntries.categoryId, cats.map((x) => x.id)), isNull(questionEntries.deletedAt)));
    const latest = await latestVersions(db, entries.map((e) => e.id));
    const { questions: used } = await usage(db);
    return c.json({
      questions: entries.map((e) => {
        const v = latest.get(e.id)!;
        return {
          id: e.id, categoryId: e.categoryId, idnumber: e.idnumber, tags: JSON.parse(e.tags), version: v.version, status: v.status,
          content: JSON.parse(v.content), usedIn: used.get(e.id) ?? [], updatedAt: v.updatedAt ?? v.createdAt,
        };
      }),
    });
  });

  /** Several questions at once: move to a category, add or remove tags, mark draft or ready. */
  app.patch('/api/questions', async (c) => {
    const { db } = c.var;
    const me = c.var.user!;
    const body = Bulk.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: 'Invalid change', issues: body.error.issues }, 400);
    const { ids, categoryId, addTags, removeTags, status } = body.data;
    const entries = await db.select().from(questionEntries).where(and(inArray(questionEntries.id, ids), isNull(questionEntries.deletedAt)));
    if (entries.length !== new Set(ids).size) return c.json({ error: 'Some questions were not found' }, 404);
    for (const e of entries) if (!(await categoryFor(db, me, e.categoryId))) return c.json({ error: 'Some questions were not found' }, 404);
    if (categoryId) {
      if (!(await categoryFor(db, me, categoryId))) return c.json({ error: 'Category not found' }, 404);
      // ID numbers are unique within a category, so a move must not create a clash
      const there = await db.select({ id: questionEntries.id, idnumber: questionEntries.idnumber }).from(questionEntries)
        .where(and(eq(questionEntries.categoryId, categoryId), isNull(questionEntries.deletedAt)));
      const taken = new Set(there.filter((x) => !ids.includes(x.id) && x.idnumber).map((x) => x.idnumber));
      const moving = entries.filter((e) => e.idnumber).map((e) => e.idnumber!);
      const clash = moving.filter((n, i) => taken.has(n) || moving.indexOf(n) !== i);
      if (clash.length) return c.json({ error: `These ID numbers are already used in that category: ${[...new Set(clash)].join(', ')}`, clash }, 409);
    }
    for (const e of entries) {
      const tags = new Set<string>(JSON.parse(e.tags));
      addTags.forEach((t) => tags.add(t));
      removeTags.forEach((t) => tags.delete(t));
      await db.update(questionEntries).set({ categoryId: categoryId ?? e.categoryId, tags: JSON.stringify([...tags]) }).where(eq(questionEntries.id, e.id));
    }
    if (status) {
      // status is a property of the version, and changing it doesn't make a new one (as in Moodle)
      const latest = await latestVersions(db, entries.map((e) => e.id));
      for (const v of latest.values()) await db.update(questionVersions).set({ status }).where(eq(questionVersions.id, v.id));
    }
    return c.json({ ok: true, changed: entries.length });
  });

  /** Delete a question. Refused while a quiz uses it, so no quiz breaks. */
  app.delete('/api/questions/:id', async (c) => {
    const { db } = c.var;
    const [entry] = await db.select().from(questionEntries).where(and(eq(questionEntries.id, param(c, 'id')), isNull(questionEntries.deletedAt)));
    if (!entry || !(await categoryFor(db, c.var.user!, entry.categoryId))) return c.json({ error: 'Question not found' }, 404);
    const used = (await usage(db)).questions.get(entry.id) ?? [];
    if (used.length) return c.json({ error: `Used in ${used.map((u) => `“${u.title}”`).join(', ')}`, usedIn: used }, 409);
    await db.update(questionEntries).set({ deletedAt: Date.now() }).where(eq(questionEntries.id, entry.id));
    return c.json({ ok: true });
  });

  /** Rename a category or move it under another one in the same bank. */
  app.patch('/api/categories/:id', async (c) => {
    const { db } = c.var;
    const found = await categoryFor(db, c.var.user!, param(c, 'id'));
    if (!found) return c.json({ error: 'Category not found' }, 404);
    const body = CategoryPatch.safeParse(await readJson(c));
    if (!body.success) return c.json({ error: 'Invalid change' }, 400);
    const { name, parentId } = body.data;
    if (parentId) {
      const ids = await subtree(db, found.cat, true);
      if (ids.includes(parentId)) return c.json({ error: 'A category cannot go inside itself' }, 400);
      const [parent] = await db.select().from(categories).where(and(eq(categories.id, parentId), eq(categories.bankId, found.cat.bankId)));
      if (!parent) return c.json({ error: 'The parent category is not in this bank' }, 400);
    }
    await db.update(categories).set({ name: name ?? found.cat.name, parentId: parentId === undefined ? found.cat.parentId : parentId }).where(eq(categories.id, found.cat.id));
    return c.json({ ok: true });
  });

  /** Delete an empty category; never the bank's last top-level one. */
  app.delete('/api/categories/:id', async (c) => {
    const { db } = c.var;
    const found = await categoryFor(db, c.var.user!, param(c, 'id'));
    if (!found) return c.json({ error: 'Category not found' }, 404);
    const [child] = await db.select({ id: categories.id }).from(categories).where(eq(categories.parentId, found.cat.id));
    const [question] = await db.select({ id: questionEntries.id }).from(questionEntries).where(and(eq(questionEntries.categoryId, found.cat.id), isNull(questionEntries.deletedAt)));
    if (child || question) return c.json({ error: 'Only an empty category can be deleted' }, 409);
    if ((await usage(db)).pools.get(found.cat.id)?.length) return c.json({ error: 'A quiz draws random questions from this category' }, 409);
    const tops = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.bankId, found.cat.bankId), isNull(categories.parentId)));
    if (!found.cat.parentId && tops.length <= 1) return c.json({ error: 'A bank keeps at least one category' }, 409);
    await db.delete(categories).where(eq(categories.id, found.cat.id));
    return c.json({ ok: true });
  });

  /**
   * What a random slot draws from: ready questions in the category (and its subcategories if asked),
   * leaving out the ones the quiz already uses in fixed slots, as Moodle does.
   */
  app.get('/api/categories/:id/pool', async (c) => {
    const { db } = c.var;
    const found = await categoryFor(db, c.var.user!, param(c, 'id'));
    if (!found) return c.json({ error: 'Category not found' }, 404);
    const ids = await subtree(db, found.cat, c.req.query('sub') === '1');
    const exclude = new Set((c.req.query('exclude') ?? '').split(',').filter(Boolean));
    const entries = await db.select().from(questionEntries).where(and(inArray(questionEntries.categoryId, ids), isNull(questionEntries.deletedAt)));
    const latest = await latestVersions(db, entries.map((e) => e.id));
    // only questions tagged with any of these (Moodle's default tag filter), and only of one type if asked
    const tags = (c.req.query('tags') ?? '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
    const qtype = c.req.query('qtype');
    const allTags = [...new Set(entries.flatMap((e) => JSON.parse(e.tags) as string[]))].sort();
    const fits = (e: typeof entries[number]) => {
      const v = latest.get(e.id);
      if (!v) return false;
      if (qtype && (JSON.parse(v.content) as { qtype: string }).qtype !== qtype) return false;
      return !tags.length || (JSON.parse(e.tags) as string[]).some((t) => tags.includes(t.toLowerCase()));
    };
    const ready = entries.filter((e) => fits(e) && latest.get(e.id)?.status === 'ready');
    return c.json({
      category: { id: found.cat.id, name: found.cat.name, bankId: found.bank.id, bankName: found.bank.name },
      ready: ready.filter((e) => !exclude.has(e.id)).length,
      drafts: entries.filter((e) => fits(e) && latest.get(e.id)?.status !== 'ready').length,
      tags: allTags,
      usedInQuiz: ready.filter((e) => exclude.has(e.id)).length,
      names: ready.filter((e) => !exclude.has(e.id)).slice(0, 8).map((e) => (JSON.parse(latest.get(e.id)!.content) as { name: string }).name),
    });
  });

  /** A bank, or one category (with or without its subcategories), as Moodle XML. Ready questions only. */
  app.get('/api/banks/:id/export/xml', async (c) => {
    const { db, storage } = c.var;
    const bank = await bankFor(db, c.var.user!, param(c, 'id'));
    if (!bank) return c.json({ error: 'Bank not found' }, 404);
    const all = await db.select().from(categories).where(eq(categories.bankId, bank.id)).orderBy(asc(categories.sortOrder));
    const rootId = c.req.query('category');
    const root = rootId ? all.find((x) => x.id === rootId) : undefined;
    if (rootId && !root) return c.json({ error: 'Category not found' }, 404);
    const ids = root ? await subtree(db, root, c.req.query('sub') !== '0') : all.map((x) => x.id);
    const cats: ExportCategory[] = all.filter((x) => ids.includes(x.id)).map((x) => ({ id: x.id, name: x.name, parentId: x.parentId && ids.includes(x.parentId) ? x.parentId : null }));
    const entries = ids.length ? await db.select().from(questionEntries).where(and(inArray(questionEntries.categoryId, ids), isNull(questionEntries.deletedAt))) : [];
    const latest = await latestVersions(db, entries.map((e) => e.id));
    const questions: ExportQuestion[] = entries.flatMap((e) => {
      const v = latest.get(e.id);
      if (!v || v.status !== 'ready') return [];
      return [{ entryId: e.id, categoryId: e.categoryId, idnumber: e.idnumber, tags: JSON.parse(e.tags), version: v.version, content: QuestionContent.parse(JSON.parse(v.content)) }];
    });
    const mediaIds = [...new Set(questions.flatMap((q) => [...q.content.textFiles.map((f) => f.mediaId), ...[backgroundOf(q.content)?.mediaId ?? []].flat()]))];
    const files: ExportBundle['files'] = new Map();
    if (mediaIds.length) {
      for (const m of await db.select().from(media).where(inArray(media.id, mediaIds))) {
        const obj = await storage.get(m.storageKey);
        if (obj) files.set(m.id, { data: new Uint8Array(await new Response(obj.body).arrayBuffer()), mimetype: m.mime });
      }
    }
    const xml = buildMoodleXml({ title: bank.name, quiz: { format: 'quizby-quiz', version: 1, settings: {} as never, sections: [] }, categories: cats, questions, files });
    const name = `${(root?.name ?? bank.name).normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'questions'}.xml`;
    return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` } });
  });
}
