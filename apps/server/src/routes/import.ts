import type { Hono } from 'hono';
import { and, eq, isNull } from 'drizzle-orm';
import { newId, QuestionContent } from '@quizby/schema';
import { ImportError, parseMoodleXml, type ImportNote } from '@quizby/moodle';
import { bankFor } from '../access';
import { categories, media, questionEntries, questionVersions } from '../db';
import type { AppEnv } from '../env';
import { param } from '../http';
import { IMAGE_TYPES, safeName, sniff } from './media';

/**
 * Moodle XML into a bank. `dryRun=1` reports what would happen and writes nothing (the editor shows that first);
 * otherwise categories are found or made, images stored, and the questions saved as ready, version 1.
 * `into` puts the file's categories inside one of the bank's categories instead of at the bank's top.
 */
export function importRoutes(app: Hono<AppEnv>) {
  app.post('/api/banks/:id/import', async (c) => {
    const { db, storage, config } = c.var;
    const me = c.var.user!;
    const bank = await bankFor(db, me, param(c, 'id'));
    if (!bank) return c.json({ error: 'Bank not found' }, 404);
    const raw = new Uint8Array(await c.req.arrayBuffer());
    if (!raw.length) return c.json({ error: 'The file is empty' }, 400);
    if (raw.length > config.maxUploadBytes) return c.json({ error: 'The file is too large' }, 413);
    const dryRun = c.req.query('dryRun') === '1';
    const intoId = c.req.query('into') || null;

    let parsed;
    try {
      parsed = parseMoodleXml(new TextDecoder().decode(raw));
    } catch (e) {
      if (e instanceof ImportError) return c.json({ error: e.message }, 400);
      throw e;
    }

    const cats = await db.select().from(categories).where(eq(categories.bankId, bank.id));
    if (intoId && !cats.some((x) => x.id === intoId)) return c.json({ error: 'That category is not in this bank' }, 400);
    const tops = cats.filter((x) => !x.parentId).sort((a, b) => a.sortOrder - b.sortOrder);
    const fallback = intoId ?? tops[0]?.id;

    // Categories: find each path below the starting point, or plan (and, for real, make) the missing ones.
    const made: string[] = [];
    const known = cats.map((x) => ({ ...x }));
    const resolve = async (path: string[]): Promise<string> => {
      if (!path.length) return fallback!;
      let parent: string | null = intoId;
      for (let i = 0; i < path.length; i++) {
        const name = path[i];
        const hit = known.find((x) => x.parentId === parent && x.name === name);
        if (hit) { parent = hit.id; continue; }
        const id = newId();
        const sortOrder = known.filter((x) => x.parentId === parent).length;
        if (!dryRun) await db.insert(categories).values({ id, bankId: bank.id, parentId: parent, name, sortOrder });
        known.push({ id, bankId: bank.id, parentId: parent, name, sortOrder });
        made.push(path.slice(0, i + 1).join(' / '));
        parent = id;
      }
      return parent!;
    };
    for (const p of parsed.categories) await resolve(p);

    const changed: ImportNote[] = [...parsed.changed];
    const skipped: ImportNote[] = [...parsed.skipped];
    const taken = new Map<string, Set<string>>();
    const idnumbersIn = async (catId: string) => {
      if (!taken.has(catId)) {
        const rows = await db.select({ idnumber: questionEntries.idnumber }).from(questionEntries)
          .where(and(eq(questionEntries.categoryId, catId), isNull(questionEntries.deletedAt)));
        taken.set(catId, new Set(rows.flatMap((r) => (r.idnumber ? [r.idnumber] : []))));
      }
      return taken.get(catId)!;
    };

    let saved = 0;
    const types: Record<string, number> = {};
    const now = Date.now();
    for (const q of parsed.questions) {
      const catId = await resolve(q.path);
      const note = (message: string) => changed.push({ question: q.content.name, qtype: q.content.qtype, message });
      let idnumber = q.idnumber;
      if (idnumber) {
        const set = await idnumbersIn(catId);
        if (set.has(idnumber)) { note(`Its ID number “${idnumber}” is already used in that category, so it came in without one.`); idnumber = null; }
        else set.add(idnumber);
      }
      // Files: only images, checked by their first bytes; the HTML follows any change to a file's name.
      let content = q.content;
      const textFiles: { mediaId: string; filename: string }[] = [];
      let bg: { mediaId: string; filename: string } | null = null;
      let lost = false;
      for (const f of q.files) {
        const mime = sniff(f.data.subarray(0, 16));
        if (!mime || !IMAGE_TYPES[mime]) { note(`The file “${f.name}” isn't an image Quizby takes (PNG, JPEG, GIF or WebP), so it was left out.`); lost = true; continue; }
        if (f.data.length > config.maxUploadBytes) { note(`The file “${f.name}” is too large, so it was left out.`); lost = true; continue; }
        const filename = safeName(f.name, IMAGE_TYPES[mime]);
        const mediaId = newId();
        if (!dryRun) {
          const storageKey = `media/${bank.id}/${mediaId}`;
          await storage.put(storageKey, f.data, { size: f.data.length, contentType: mime });
          await db.insert(media).values({ id: mediaId, bankId: bank.id, ownerId: me.id, filename, mime, size: f.data.length, storageKey, createdAt: now });
        }
        const ref = { mediaId, filename };
        if ((content.qtype === 'ddimageortext' || content.qtype === 'ddmarker') && content.background?.filename === f.name) bg = ref;
        else textFiles.push(ref);
        if (filename !== f.name) {
          const from = (s: string) => s.split(`@@PLUGINFILE@@/${f.name}`).join(`@@PLUGINFILE@@/${filename}`).split(`@@PLUGINFILE@@/${encodeURIComponent(f.name)}`).join(`@@PLUGINFILE@@/${filename}`);
          content = { ...content, text: from(content.text) };
        }
      }
      if (content.qtype === 'ddimageortext' || content.qtype === 'ddmarker') {
        if (!bg) { skipped.push({ question: q.content.name, qtype: q.content.qtype, message: 'Its background image could not be used.' }); continue; }
        content = { ...content, background: bg };
      }
      if (lost) content = { ...content, text: content.text.replace(/<img[^>]*@@PLUGINFILE@@[^>]*>/gi, (tag) => (textFiles.some((t) => tag.includes(t.filename)) ? tag : '')) };
      const final = QuestionContent.parse({ ...content, textFiles });
      types[final.qtype] = (types[final.qtype] ?? 0) + 1;
      saved++;
      if (dryRun) continue;
      const entryId = newId();
      await db.insert(questionEntries).values({ id: entryId, categoryId: catId, idnumber, tags: JSON.stringify(q.tags), createdBy: me.id, createdAt: now });
      await db.insert(questionVersions).values({ id: newId(), entryId, version: 1, status: 'ready', content: JSON.stringify(final), createdBy: me.id, createdAt: now });
    }

    return c.json({ dryRun, questions: saved, types, newCategories: made, skipped, changed });
  });
}

export type ImportReport = { dryRun: boolean; questions: number; types: Record<string, number>; newCategories: string[]; skipped: ImportNote[]; changed: ImportNote[] };
