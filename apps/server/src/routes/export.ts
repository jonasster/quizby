import type { Hono } from 'hono';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { flattenSlots, newId, parseQuiz, QuestionContent, isInfoOnly, questionProblems, type QuestionProblem, type QuizDoc, type Slot, backgroundOf } from '@quizby/schema';
import { buildMbz, buildMoodleXml, ExportError, type ExportBundle, type ExportCategory, type ExportQuestion } from '@quizby/moodle';
import { quizFor } from '../access';
import { requireUser } from '../auth';
import { categories, type Db, media, questionEntries, questionVersions, quizExports } from '../db';
import type { AppEnv } from '../env';
import { param } from '../http';
import type { StorageAdapter } from '../storage';

/**
 * Gathers what an export needs: the questions the fixed slots use (the version each slot asks for),
 * every question in the categories random slots draw from, those categories and their parents,
 * and the files the questions show.
 */
export async function gatherBundle(db: Db, storage: StorageAdapter, title: string, quiz: QuizDoc): Promise<ExportBundle> {
  return (await collect(db, storage, title, quiz)).bundle;
}

/** The bundle, plus the version rows it uses (so an export can mark them as sent to Moodle). */
async function collect(db: Db, storage: StorageAdapter | null, title: string, quiz: QuizDoc) {
  const slots = flattenSlots(quiz).map((s) => s.slot);
  const fixedIds = [...new Set(slots.flatMap((s) => (s.kind === 'question' ? [s.entryId] : [])))];
  const randomCats = [...new Set(slots.flatMap((s) => (s.kind === 'random' ? [s.categoryId] : [])))];
  // A random slot that includes subcategories draws from the whole subtree, so all of it goes to Moodle.
  const pools = await poolCategories(db, slots);
  const poolCats = [...new Set([...pools.values()].flat())];

  const entries = new Map<string, typeof questionEntries.$inferSelect>();
  const addEntries = (rows: (typeof questionEntries.$inferSelect)[]) => rows.forEach((r) => entries.set(r.id, r));
  if (fixedIds.length) addEntries(await db.select().from(questionEntries).where(inArray(questionEntries.id, fixedIds)));
  for (const id of fixedIds) if (!entries.has(id)) throw new ExportError('A slot points at a question that no longer exists.');
  if (poolCats.length) {
    addEntries(await db.select().from(questionEntries).where(and(inArray(questionEntries.categoryId, poolCats), isNull(questionEntries.deletedAt))));
  }

  // Versions: a fixed slot may pin one; everything else uses the latest ready version.
  const pinned = new Map(slots.flatMap((s) => (s.kind === 'question' && s.version !== 'latest' ? [[s.entryId, s.version] as const] : [])));
  const all = entries.size ? await db.select().from(questionVersions).where(inArray(questionVersions.entryId, [...entries.keys()])).orderBy(desc(questionVersions.version)) : [];
  const chosen = new Map<string, typeof questionVersions.$inferSelect>();
  for (const v of all) {
    if (chosen.has(v.entryId)) continue;
    const want = pinned.get(v.entryId);
    if (want ? v.version === want : v.status === 'ready') chosen.set(v.entryId, v);
  }

  const questions: ExportQuestion[] = [];
  for (const e of entries.values()) {
    const v = chosen.get(e.id);
    if (!v) {
      if (fixedIds.includes(e.id)) {
        const latest = all.find((x) => x.entryId === e.id);
        const name = latest ? (JSON.parse(latest.content) as { name: string }).name : e.id;
        throw new ExportError(`“${name}” is a draft. Mark it ready, or take it out of the quiz.`);
      }
      continue; // a draft in a random pool is left out of the draw, as in Moodle
    }
    questions.push({ entryId: e.id, categoryId: e.categoryId, idnumber: e.idnumber, tags: JSON.parse(e.tags), version: v.version, content: QuestionContent.parse(JSON.parse(v.content)) });
  }

  // Random short-answer matching draws from the short-answer questions in its own category, so they go to Moodle
  // with it (ready ones, latest version), even when no slot uses them.
  const saPools = new Map<string, number>();
  for (const r of questions.filter((q) => q.content.qtype === 'randomsamatch')) {
    const c = r.content as Extract<QuestionContent, { qtype: 'randomsamatch' }>;
    const cats = await subtreeIds(db, r.categoryId, c.includeSubcategories);
    const rows = await db.select().from(questionEntries).where(and(inArray(questionEntries.categoryId, cats), isNull(questionEntries.deletedAt)));
    const vers = rows.length ? await db.select().from(questionVersions).where(inArray(questionVersions.entryId, rows.map((x) => x.id))).orderBy(desc(questionVersions.version)) : [];
    let n = 0;
    for (const e of rows) {
      const v = vers.find((x) => x.entryId === e.id && x.status === 'ready');
      if (!v) continue;
      const content = QuestionContent.parse(JSON.parse(v.content));
      if (content.qtype !== 'shortanswer') continue;
      n++;
      if (!questions.some((q) => q.entryId === e.id)) {
        questions.push({ entryId: e.id, categoryId: e.categoryId, idnumber: e.idnumber, tags: JSON.parse(e.tags), version: v.version, content });
        chosen.set(e.id, v);
      }
    }
    saPools.set(r.entryId, n);
  }

  // Categories with their parents, parents first.
  const catRows = new Map<string, typeof categories.$inferSelect>();
  let want = [...new Set([...questions.map((q) => q.categoryId), ...poolCats])];
  while (want.length) {
    const rows = await db.select().from(categories).where(inArray(categories.id, want));
    rows.forEach((r) => catRows.set(r.id, r));
    want = rows.flatMap((r) => (r.parentId && !catRows.has(r.parentId) ? [r.parentId] : []));
  }
  for (const id of randomCats) if (!catRows.has(id)) throw new ExportError('A random slot draws from a category that no longer exists.');
  const ordered: ExportCategory[] = [];
  const visit = (id: string) => {
    const r = catRows.get(id)!;
    if (ordered.some((c) => c.id === id)) return;
    if (r.parentId && catRows.has(r.parentId)) visit(r.parentId);
    ordered.push({ id: r.id, name: r.name, parentId: r.parentId && catRows.has(r.parentId) ? r.parentId : null });
  };
  [...catRows.values()].sort((a, b) => a.sortOrder - b.sortOrder).forEach((r) => visit(r.id));


  // Files.
  const mediaIds = [...new Set(questions.flatMap((q) => [...q.content.textFiles.map((f) => f.mediaId), ...[backgroundOf(q.content)?.mediaId ?? []].flat()]))];
  const files: ExportBundle['files'] = new Map();
  if (mediaIds.length && storage) {
    for (const m of await db.select().from(media).where(inArray(media.id, mediaIds))) {
      const obj = await storage.get(m.storageKey);
      if (!obj) continue;
      files.set(m.id, { data: new Uint8Array(await new Response(obj.body).arrayBuffer()), mimetype: m.mime });
    }
  }
  const versionIds = questions.map((q) => chosen.get(q.entryId)!.id);
  const bundle: ExportBundle = { title, quiz, categories: ordered, questions, files };
  return { bundle, versionIds, pools, saPools };
}

async function subtreeIds(db: Db, rootId: string, withSub: boolean) {
  if (!withSub) return [rootId];
  const [root] = await db.select().from(categories).where(eq(categories.id, rootId));
  if (!root) return [rootId];
  const all = await db.select({ id: categories.id, parentId: categories.parentId }).from(categories).where(eq(categories.bankId, root.bankId));
  const ids = [root.id];
  for (let i = 0; i < ids.length; i++) ids.push(...all.filter((c) => c.parentId === ids[i]).map((c) => c.id));
  return ids;
}

/** For each random slot's category: the categories it draws from (itself, or its whole subtree). */
async function poolCategories(db: Db, slots: Slot[]) {
  const out = new Map<string, string[]>();
  for (const s of slots) {
    if (s.kind !== 'random') continue;
    const key = `${s.categoryId}:${s.includeSubcategories ? 1 : 0}`;
    if (out.has(key)) continue;
    out.set(key, await subtreeIds(db, s.categoryId, s.includeSubcategories));
  }
  return out;
}

/**
 * What the export dialog shows before a download: what Moodle will get, and what a teacher should fix
 * first. An export that would fail says why instead.
 */
export async function exportCheck(db: Db, quiz: QuizDoc) {
  const layout = flattenSlots(quiz);
  const base = {
    slots: layout.length, pages: layout.length ? layout[layout.length - 1].page : 0,
    maxGrade: quiz.settings.maxGrade, gradeToPass: quiz.settings.gradeToPass, behaviour: quiz.settings.behaviour,
  };
  try {
    const { bundle, pools, saPools } = await collect(db, null, '', quiz);
    const fixed = new Set(layout.flatMap(({ slot }) => (slot.kind === 'question' ? [slot.entryId] : [])));
    const draws = new Map<string, number>();
    for (const { slot } of layout) if (slot.kind === 'random') { const k = `${slot.categoryId}:${slot.includeSubcategories ? 1 : 0}:${slot.tags.join(',')}`; draws.set(k, (draws.get(k) ?? 0) + 1); }
    const warned = new Set<string>();
    const byEntry = new Map(bundle.questions.map((q) => [q.entryId, q]));
    let marks = 0;
    const problems: { number: number; label: string; entryId: string; name: string; problems: QuestionProblem[] }[] = [];
    let shown = 0; // Moodle numbers questions but not information items
    const types: Record<string, number> = {};
    for (const { slot, number } of layout) {
      if (slot.kind !== 'question') {
        marks += slot.maxMark;
        const label = String(++shown);
        // Moodle won't draw a question twice in an attempt, nor one the quiz already has as a fixed question
        const k = `${slot.categoryId}:${slot.includeSubcategories ? 1 : 0}:${slot.tags.join(',')}`;
        const cats = new Set(pools.get(k.split(':').slice(0, 2).join(':')) ?? []);
        const tags = slot.tags.map((t) => t.toLowerCase());
        const ready = bundle.questions.filter((q) => cats.has(q.categoryId) && !fixed.has(q.entryId)
          && (!tags.length || q.tags.some((t) => tags.includes(t.toLowerCase())))).length;
        if (ready < (draws.get(k) ?? 0) && !warned.has(k)) {
          warned.add(k);
          problems.push({ number, label, entryId: slot.id, name: bundle.categories.find((c) => c.id === slot.categoryId)?.name ?? '', problems: ['tooFewRandom'] });
        }
        continue;
      }
      const q = byEntry.get(slot.entryId)!;
      const label = isInfoOnly(q.content) ? 'i' : String(++shown);
      marks += slot.maxMark ?? q.content.defaultMark;
      types[q.content.qtype] = (types[q.content.qtype] ?? 0) + 1;
      const p = questionProblems(q.content);
      if (q.content.qtype === 'randomsamatch' && (saPools.get(q.entryId) ?? 0) < q.content.choose) p.push('tooFewShortAnswers');
      if (p.length) problems.push({ number, label, entryId: slot.entryId, name: q.content.name, problems: p });
    }
    return { ok: true as const, ...base, marks, types, problems };
  } catch (err) {
    if (err instanceof ExportError) return { ok: false as const, ...base, error: err.message };
    throw err;
  }
}

const fileName = (title: string, ext: string) => `${title.normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'quiz'}.${ext}`;

export function exportRoutes(app: Hono<AppEnv>) {
  app.use('/api/quizzes/:id/export/*', requireUser);

  app.get('/api/quizzes/:id/export-check', async (c) => {
    const q = await quizFor(c.var.db, c.var.user!, param(c, 'id'));
    if (!q) return c.json({ error: 'Quiz not found' }, 404);
    const doc = parseQuiz(JSON.parse(q.doc));
    const check = await exportCheck(c.var.db, doc);
    return c.json({ ...check, lastExport: await changesSinceExport(c.var.db, q.id, q.title, doc) });
  });

  app.get('/api/quizzes/:id/export/:format', async (c) => {
    const { db, storage } = c.var;
    const q = await quizFor(db, c.var.user!, param(c, 'id'));
    if (!q) return c.json({ error: 'Quiz not found' }, 404);
    const format = param(c, 'format');
    if (format !== 'mbz' && format !== 'xml') return c.json({ error: 'Unknown format' }, 404);
    try {
      const { bundle, versionIds } = await collect(db, storage, q.title, parseQuiz(JSON.parse(q.doc)));
      // From here on, editing these questions makes new versions: Moodle has (or soon will have) these.
      if (versionIds.length) {
        await db.update(questionVersions).set({ exportedAt: Date.now() }).where(and(inArray(questionVersions.id, versionIds), isNull(questionVersions.exportedAt)));
      }
      if (format === 'mbz') {
        const name = fileName(q.title, 'mbz');
        const snapshot = {
          title: q.title, doc: bundle.quiz,
          versions: Object.fromEntries(bundle.questions.map((x) => [x.entryId, x.version])),
          names: Object.fromEntries(bundle.questions.map((x) => [x.entryId, x.content.name])),
        };
        const mbz = await buildMbz(bundle, name);
        // only a backup that was actually built counts as the copy Moodle has
        await db.insert(quizExports).values({ id: newId(), quizId: q.id, userId: c.var.user!.id, snapshot: JSON.stringify(snapshot), createdAt: Date.now() });
        return new Response(mbz as Uint8Array<ArrayBuffer>, {
          headers: { 'Content-Type': 'application/vnd.moodle.backup', 'Content-Disposition': `attachment; filename="${name}"` },
        });
      }
      return new Response(buildMoodleXml(bundle), {
        headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="${fileName(q.title, 'xml')}"` },
      });
    } catch (err) {
      if (err instanceof ExportError) return c.json({ error: err.message }, 422);
      throw err;
    }
  });
}

interface Snapshot { title: string; doc: QuizDoc; versions: Record<string, number>; names: Record<string, string> }

/**
 * What changed since the last .mbz download: settings (each as old and new value), the title, questions added,
 * removed or edited (a newer version than the one Moodle got), and whether the order or pages changed.
 */
export async function changesSinceExport(db: Db, quizId: string, title: string, doc: QuizDoc) {
  const [last] = await db.select().from(quizExports).where(eq(quizExports.quizId, quizId)).orderBy(desc(quizExports.createdAt)).limit(1);
  if (!last) return null;
  const then = JSON.parse(last.snapshot) as Snapshot;
  const settings = (Object.keys(doc.settings) as (keyof QuizDoc['settings'])[])
    .filter((k) => JSON.stringify(doc.settings[k]) !== JSON.stringify(then.doc.settings[k]))
    .map((k) => ({ key: k, from: then.doc.settings[k] ?? null, to: doc.settings[k] }));
  const slotsNow = flattenSlots(doc);
  const slotsThen = flattenSlots(then.doc);
  const fixed = (l: typeof slotsNow) => l.flatMap(({ slot }) => (slot.kind === 'question' ? [slot.entryId] : []));
  const nowIds = fixed(slotsNow);
  const thenIds = fixed(slotsThen);
  const latest = nowIds.length ? await db.select().from(questionVersions).where(inArray(questionVersions.entryId, nowIds)).orderBy(desc(questionVersions.version)) : [];
  const current = new Map<string, { version: number; name: string }>();
  for (const v of latest) if (!current.has(v.entryId)) current.set(v.entryId, { version: v.version, name: (JSON.parse(v.content) as { name: string }).name });
  const shape = (l: typeof slotsNow) => JSON.stringify(l.map(({ slot, page }) => [slot.kind === 'question' ? slot.entryId : `random:${slot.categoryId}:${slot.tags.join(',')}`, page]));
  const sections = (d: QuizDoc) => JSON.stringify(d.sections.map((x) => [x.heading, x.shuffle, x.pages.length]));
  return {
    at: last.createdAt,
    title: title !== then.title ? { from: then.title, to: title } : null,
    settings,
    added: nowIds.filter((id) => !thenIds.includes(id)).map((id) => current.get(id)?.name ?? id),
    removed: thenIds.filter((id) => !nowIds.includes(id)).map((id) => then.names[id] ?? id),
    edited: nowIds.filter((id) => thenIds.includes(id) && current.has(id) && then.versions[id] !== undefined && current.get(id)!.version > then.versions[id])
      .map((id) => current.get(id)!.name),
    randomChanged: slotsNow.filter((x) => x.slot.kind === 'random').length !== slotsThen.filter((x) => x.slot.kind === 'random').length,
    layoutChanged: shape(slotsNow) !== shape(slotsThen) || sections(doc) !== sections(then.doc),
  };
}
