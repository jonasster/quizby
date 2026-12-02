import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { buildApp } from './app';
import { hashPassword } from './auth';
import { users } from './db';
import { openDb } from './db-node';
import type { AppEnv } from './env';
import { nodeDeps } from './node-deps';
import { localStorage } from './storage-node';

let app: Hono<AppEnv>;
let tmp: string;
const PASSWORD = 'test-password-123';
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quizby-test-'));
  const db = await openDb(':memory:');
  for (const [id, email, role] of [['u1', 'author@example.test', 'author'], ['u2', 'other@example.test', 'author'], ['u3', 'admin@example.test', 'admin']] as const) {
    await db.insert(users).values({ id, email, name: email, role, passwordHash: await hashPassword(PASSWORD), createdAt: Date.now() });
  }
  const deps = nodeDeps(db, localStorage(tmp));
  app = buildApp(async (c, next) => {
    c.set('db', deps.db);
    c.set('storage', deps.storage);
    c.set('config', deps.config);
    await next();
  });
});

afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A signed-in client: keeps the session cookie between requests. */
async function signIn(email: string) {
  const res = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
    const init: RequestInit = { method, headers: { cookie, ...headers } };
    if (body instanceof Uint8Array) init.body = body as Uint8Array<ArrayBuffer>;
    else if (body !== undefined) {
      init.body = JSON.stringify(body);
      (init.headers as Record<string, string>)['content-type'] = 'application/json';
    }
    const r = await app.request(url, init);
    const type = r.headers.get('content-type') ?? '';
    return { status: r.status, json: type.includes('json') ? await r.json() : null, bytes: type.includes('json') ? null : new Uint8Array(await r.arrayBuffer()), headers: r.headers };
  };
  return call;
}

describe('accounts', () => {
  it('refuses wrong passwords and anonymous requests', async () => {
    const bad = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'author@example.test', password: 'nope-nope-nope' }) });
    expect(bad.status).toBe(401);
    expect((await app.request('/api/quizzes')).status).toBe(401);
  });

  it('blocks cookie writes from another site', async () => {
    const call = await signIn('author@example.test');
    const res = await call('POST', '/api/quizzes', { title: 'x' }, { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
  });
});

describe('quizzes', () => {
  it('creates a quiz with its own bank and default category, and finds it again', async () => {
    const call = await signIn('author@example.test');
    const created = await call('POST', '/api/quizzes', { title: 'Week 3 self-test' });
    expect(created.status).toBe(201);
    const id = created.json.quiz.id;
    const list = await call('GET', '/api/quizzes');
    expect(list.json.quizzes.map((q: { id: string }) => q.id)).toContain(id);
    const got = await call('GET', `/api/quizzes/${id}`);
    expect(got.json.quiz.doc.format).toBe('quizby-quiz');
    expect(got.json.bank).toMatchObject({ kind: 'quiz', quizId: id });
    const cats = await call('GET', `/api/banks/${got.json.bank.id}/categories`);
    expect(cats.json.categories.map((c: { name: string }) => c.name)).toEqual(['Default for Week 3 self-test']);
  });

  it('keeps other authors out', async () => {
    const mine = await signIn('author@example.test');
    const theirs = await signIn('other@example.test');
    const { json } = await mine('POST', '/api/quizzes', { title: 'Private' });
    expect((await theirs('GET', `/api/quizzes/${json.quiz.id}`)).status).toBe(404);
    expect((await theirs('GET', '/api/quizzes')).json.quizzes.some((q: { id: string }) => q.id === json.quiz.id)).toBe(false);
    const admin = await signIn('admin@example.test');
    expect((await admin('GET', `/api/quizzes/${json.quiz.id}`)).status).toBe(200);
  });

  it('autosaves with revisions and refuses a stale save', async () => {
    const call = await signIn('author@example.test');
    const { json } = await call('POST', '/api/quizzes', { title: 'Autosave' });
    const id = json.quiz.id;
    const { json: got } = await call('GET', `/api/quizzes/${id}`);
    const doc = { ...got.quiz.doc, settings: { ...got.quiz.doc.settings, attempts: 2 } };
    const first = await call('PUT', `/api/quizzes/${id}`, { doc, revision: 1, title: 'Autosave, renamed' });
    expect(first.json.revision).toBe(2);
    const stale = await call('PUT', `/api/quizzes/${id}`, { doc, revision: 1 });
    expect(stale.status).toBe(409);
    const again = await call('GET', `/api/quizzes/${id}`);
    expect(again.json.quiz).toMatchObject({ title: 'Autosave, renamed', revision: 2 });
    expect(again.json.quiz.doc.settings.attempts).toBe(2);
    const invalid = await call('PUT', `/api/quizzes/${id}`, { doc: { format: 'nope' }, revision: 2 });
    expect(invalid.status).toBe(422);
  });
});

describe('questions and export', () => {
  it('versions questions, guards ID numbers, uploads images and exports a quiz Moodle can restore', async () => {
    const call = await signIn('author@example.test');
    const { json } = await call('POST', '/api/quizzes', { title: 'Export test' });
    const quizId = json.quiz.id;
    const { json: got } = await call('GET', `/api/quizzes/${quizId}`);
    const bankId = got.bank.id;
    const [cat] = (await call('GET', `/api/banks/${bankId}/categories`)).json.categories;
    const pool = (await call('POST', `/api/banks/${bankId}/categories`, { name: 'Pool' })).json.category;

    const upload = await call('POST', `/api/banks/${bankId}/media`, PNG, { 'x-filename': 'cell picture.png', 'content-type': 'image/png' });
    expect(upload.status).toBe(201);
    expect(upload.json.media.filename).toBe('cell-picture.png');
    const notImage = await call('POST', `/api/banks/${bankId}/media`, new TextEncoder().encode('<svg></svg>'), { 'x-filename': 'x.svg' });
    expect(notImage.status).toBe(415);

    const mc = await call('POST', '/api/questions', {
      categoryId: cat.id, idnumber: 'Q1', tags: ['week3'],
      content: {
        qtype: 'multichoice', name: 'Organelle', text: '<p>Which?</p><img src="@@PLUGINFILE@@/cell-picture.png">',
        textFiles: [{ mediaId: upload.json.media.id, filename: 'cell-picture.png' }],
        choices: [{ id: 'a', text: 'Chloroplast', fraction: 1 }, { id: 'b', text: 'Nucleus', fraction: 0 }],
      },
    });
    expect(mc.status).toBe(201);
    const dup = await call('POST', '/api/questions', { categoryId: cat.id, idnumber: 'Q1', content: { qtype: 'truefalse', name: 'x', text: '<p>x</p>', correct: true } });
    expect(dup.status).toBe(409);
    for (const t of ['A', 'B']) {
      await call('POST', '/api/questions', { categoryId: pool.id, content: { qtype: 'truefalse', name: t, text: `<p>${t}</p>`, correct: true } });
    }
    const mcId = mc.json.question.id;
    const edit = (name: string, text: string) => call('PUT', `/api/questions/${mcId}`, {
      idnumber: 'Q1', tags: ['week3'],
      content: {
        qtype: 'multichoice', name, text, textFiles: [{ mediaId: upload.json.media.id, filename: 'cell-picture.png' }],
        choices: [{ id: 'a', text: 'Chloroplast', fraction: 1 }, { id: 'b', text: 'Nucleus', fraction: 0 }],
      },
    });
    // Before an export, saving changes the version in place: typing doesn't make a version per keystroke.
    expect((await edit('Organelle', '<p>Which organelle?</p><img src="@@PLUGINFILE@@/cell-picture.png">')).json.question.version).toBe(1);

    const doc = got.quiz.doc;
    doc.sections[0].pages = [{ id: 'p1', slots: [{ id: 's1', kind: 'question', entryId: mcId, maxMark: 2 }] }];
    expect((await call('PUT', `/api/quizzes/${quizId}`, { doc, revision: got.quiz.revision })).status).toBe(200);
    expect((await call('GET', `/api/quizzes/${quizId}/export/mbz`)).status).toBe(200);

    // Once exported, the next save makes version 2; an unchanged save doesn't.
    expect((await edit('Organelle v2', '<p>Which one?</p>')).json.question.version).toBe(2);
    expect((await edit('Organelle v2', '<p>Which one, really?</p>')).json.question.version).toBe(2);
    expect((await call('GET', `/api/questions/${mcId}`)).json.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);

    // Pin version 1 in slot 1 (it has the image), draw one at random from the pool in slot 2.
    doc.sections[0].pages = [
      { id: 'p1', slots: [{ id: 's1', kind: 'question', entryId: mcId, version: 1, maxMark: 2 }] },
      { id: 'p2', slots: [{ id: 's2', kind: 'random', categoryId: pool.id }] },
    ];
    expect((await call('PUT', `/api/quizzes/${quizId}`, { doc, revision: got.quiz.revision + 1 })).status).toBe(200);

    const mbz = await call('GET', `/api/quizzes/${quizId}/export/mbz`);
    expect(mbz.status).toBe(200);
    expect(mbz.headers.get('content-disposition')).toContain('Export-test.mbz');
    const text = new TextDecoder().decode(mbz.bytes!);
    expect(text).toContain('<name>Organelle</name>'); // version 1, as pinned
    expect(text).toContain('<name>Pool</name>');
    expect(text).toContain('<filename>cell-picture.png</filename>');
    expect(text).toContain('<sumgrades>3.00000</sumgrades>');

    const xml = await call('GET', `/api/quizzes/${quizId}/export/xml`);
    expect(new TextDecoder().decode(xml.bytes!)).toContain('<question type="multichoice">');

    // A slot pointing at a question that doesn't exist is refused with a reason, not exported half.
    doc.sections[0].pages[0].slots[0].entryId = 'missing';
    await call('PUT', `/api/quizzes/${quizId}`, { doc, revision: got.quiz.revision + 2 });
    const broken = await call('GET', `/api/quizzes/${quizId}/export/mbz`);
    expect(broken.status).toBe(422);
    expect(broken.json.error).toMatch(/no longer exists/);
    const check = await call('GET', `/api/quizzes/${quizId}/export-check`);
    expect(check.json).toMatchObject({ ok: false, error: expect.stringMatching(/no longer exists/) });
  });

  it('checks a quiz before export: marks, types and problems to fix', async () => {
    const call = await signIn('author@example.test');
    const { json } = await call('POST', '/api/quizzes', { title: 'Check test' });
    const { json: got } = await call('GET', `/api/quizzes/${json.quiz.id}`);
    const [cat] = (await call('GET', `/api/banks/${got.bank.id}/categories`)).json.categories;
    const id = 'qcheck0001';
    const made = await call('POST', '/api/questions', {
      id, categoryId: cat.id,
      content: { qtype: 'multichoice', name: 'No right answer', text: '<p>Pick</p>', choices: [{ id: 'a', text: 'A', fraction: 0 }, { id: 'b', text: '', fraction: 0 }] },
    });
    expect(made.json.question.id).toBe(id);
    expect((await call('POST', '/api/questions', { id, categoryId: cat.id, content: { qtype: 'truefalse', name: 'x', text: '<p>x</p>', correct: true } })).status).toBe(409);
    const tf = await call('POST', '/api/questions', { categoryId: cat.id, content: { qtype: 'truefalse', name: 'TF', text: '<p>Cells have DNA.</p>', correct: true, defaultMark: 2 } });
    const doc = got.quiz.doc;
    doc.sections[0].pages = [{ id: 'p1', slots: [{ id: 's1', kind: 'question', entryId: id }, { id: 's2', kind: 'question', entryId: tf.json.question.id }] }];
    await call('PUT', `/api/quizzes/${json.quiz.id}`, { doc, revision: got.quiz.revision });
    const check = await call('GET', `/api/quizzes/${json.quiz.id}/export-check`);
    expect(check.json).toMatchObject({
      ok: true, slots: 2, pages: 1, marks: 3, types: { multichoice: 1, truefalse: 1 },
      problems: [{ number: 1, entryId: id, problems: ['noRightAnswer', 'emptyChoice'] }],
    });
  });
});

describe('everyday question types', () => {
  it('exports short answer, numerical with units, matching, essay and description the way Moodle writes them', async () => {
    const { appQuizMbz } = await import('./fixture');
    const { mbz, xml } = await appQuizMbz();
    const backup = new TextDecoder().decode(mbz);
    expect(backup).toContain('<qtype>description</qtype>');
    expect(backup).toMatch(/<qtype>description<\/qtype>\s*<length>0<\/length>/);
    expect(backup).toContain('<usecase>0</usecase>');
    expect(backup).toContain('<answertext>9.81</answertext>'); // a comma becomes a point
    expect(backup).toMatch(/<numerical_record id="(\d+)">\s*<answer>\1<\/answer>\s*<tolerance>0.05<\/tolerance>/);
    expect(backup).toMatch(/<showunits>0<\/showunits>\s*<unitsleft>0<\/unitsleft>\s*<unitgradingtype>1<\/unitgradingtype>\s*<unitpenalty>0.2000000<\/unitpenalty>/);
    expect(backup).toContain('<unit>cm/s²</unit>');
    expect(backup).toMatch(/<questiontext><\/questiontext>\s*<questiontextformat>1<\/questiontextformat>\s*<answertext>Digests food<\/answertext>/);
    expect(backup).toContain('<minwordlimit>20</minwordlimit>');
    expect(xml).toContain('<question type="matching">');
    expect(xml).toContain('<question type="numerical">');
    expect(xml).toContain('<unit_name>m/s²</unit_name>');
    expect(xml).toContain('<responseformat>editor</responseformat>');
  });
});

describe('question bank', () => {
  it('lists banks, reuses a question in two quizzes, moves, tags, guards deletes and counts random pools', async () => {
    const call = await signIn('author@example.test');
    const tf = (name: string) => ({ qtype: 'truefalse', name, text: `<p>${name}</p>`, correct: true });
    const shared = (await call('POST', '/api/banks', { name: 'Biology shared' })).json.bank;
    const [sharedCat] = (await call('GET', `/api/banks/${shared.id}/categories`)).json.categories;
    const sub = (await call('POST', `/api/banks/${shared.id}/categories`, { name: 'Cells', parentId: sharedCat.id })).json.category;
    const q1 = (await call('POST', '/api/questions', { categoryId: sharedCat.id, idnumber: 'B1', content: tf('Shared one') })).json.question.id;
    const q2 = (await call('POST', '/api/questions', { categoryId: sub.id, idnumber: 'B1', content: tf('Shared two') })).json.question.id;
    await call('POST', '/api/questions', { categoryId: sub.id, status: 'draft', content: tf('Draft one') });

    // two quizzes use the shared question; one also draws at random from the shared bank
    const slot = (id: string, entryId: string) => ({ id, kind: 'question', entryId, version: 'latest', maxMark: null, requirePrevious: false });
    const quizIds: string[] = [];
    for (const title of ['Quiz A', 'Quiz B']) {
      const id = (await call('POST', '/api/quizzes', { title })).json.quiz.id;
      const got = (await call('GET', `/api/quizzes/${id}`)).json;
      got.quiz.doc.sections[0].pages = [{ id: 'p', slots: [slot('s1', q1), ...(title === 'Quiz A' ? [{ id: 'r1', kind: 'random', categoryId: sharedCat.id, includeSubcategories: true }] : [])] }];
      await call('PUT', `/api/quizzes/${id}`, { doc: got.quiz.doc, revision: got.quiz.revision });
      quizIds.push(id);
    }
    const quizA = (await call('GET', `/api/quizzes/${quizIds[0]}`)).json;
    expect(quizA.questions.map((q: { id: string; bankId: string }) => [q.id, q.bankId])).toEqual([[q1, shared.id]]);

    const list = (await call('GET', '/api/banks')).json.banks;
    expect(list.find((b: { id: string }) => b.id === shared.id)).toMatchObject({ kind: 'shared', questions: 3 });
    expect(list.some((b: { quizTitle: string | null }) => b.quizTitle === 'Quiz A')).toBe(true);
    const qs = (await call('GET', `/api/banks/${shared.id}/questions`)).json.questions;
    expect(qs.find((q: { id: string }) => q.id === q1).usedIn.map((u: { title: string }) => u.title).sort()).toEqual(['Quiz A', 'Quiz B']);

    // a move that would give two questions the same ID number in one category is refused
    expect((await call('PATCH', '/api/questions', { ids: [q2], categoryId: sharedCat.id })).status).toBe(409);
    expect((await call('PATCH', '/api/questions', { ids: [q1, q2], addTags: ['week3'], status: 'draft' })).status).toBe(200);
    const after = (await call('GET', `/api/banks/${shared.id}/questions`)).json.questions;
    expect(after.filter((q: { tags: string[]; status: string }) => q.tags.includes('week3') && q.status === 'draft')).toHaveLength(2);
    await call('PATCH', '/api/questions', { ids: [q1, q2], removeTags: ['week3'], status: 'ready' });

    // in use: can't delete; unused: can
    expect((await call('DELETE', `/api/questions/${q1}`)).status).toBe(409);
    expect((await call('DELETE', `/api/questions/${q2}`)).status).toBe(200);

    // the random pool leaves out drafts and the quiz's own fixed questions
    const pool = (await call('GET', `/api/categories/${sharedCat.id}/pool?sub=1&exclude=${q1}`)).json;
    expect(pool).toMatchObject({ ready: 0, drafts: 1, usedInQuiz: 1, category: { name: sharedCat.name, bankName: 'Biology shared' } });

    // categories: rename, no loops, only empty ones go
    expect((await call('PATCH', `/api/categories/${sharedCat.id}`, { parentId: sub.id })).status).toBe(400);
    expect((await call('PATCH', `/api/categories/${sub.id}`, { name: 'Cell parts' })).status).toBe(200);
    expect((await call('DELETE', `/api/categories/${sub.id}`)).status).toBe(409); // still holds the draft

    // bank export as Moodle XML: ready questions with their category path
    const xml = await call('GET', `/api/banks/${shared.id}/export/xml`);
    const text = new TextDecoder().decode(xml.bytes!);
    expect(text).toContain('Shared one');
    expect(text).not.toContain('Draft one');
    expect(text).toContain(`$course$/top/${sharedCat.name}/Cell parts`);

    // other authors see none of it
    const other = await signIn('other@example.test');
    expect((await other('GET', '/api/banks')).json.banks.some((b: { id: string }) => b.id === shared.id)).toBe(false);
    expect((await other('PATCH', '/api/questions', { ids: [q1], addTags: ['x'] })).status).toBe(404);
  });
});

describe('random draws by tag and random matching', () => {
  it('counts tagged pools, checks random matching has enough short answers, and writes a tag filter both Moodles restore', async () => {
    const call = await signIn('author@example.test');
    const { json } = await call('POST', '/api/quizzes', { title: 'Tags and matching' });
    const got = (await call('GET', `/api/quizzes/${json.quiz.id}`)).json;
    const [cat] = (await call('GET', `/api/banks/${got.bank.id}/categories`)).json.categories;
    const tf = (name: string) => ({ qtype: 'truefalse', name, text: `<p>${name}</p>`, correct: true });
    const sa = (name: string) => ({ qtype: 'shortanswer', name, text: `<p>${name}?</p>`, answers: [{ id: 'a', text: name, fraction: 1 }] });
    await call('POST', '/api/questions', { categoryId: cat.id, tags: ['Cells'], content: tf('Tagged one') });
    await call('POST', '/api/questions', { categoryId: cat.id, tags: ['plants'], content: tf('Other tag') });
    await call('POST', '/api/questions', { categoryId: cat.id, content: sa('Oslo') });
    await call('POST', '/api/questions', { categoryId: cat.id, content: sa('Bergen') });
    await call('POST', '/api/questions', { id: 'rsmtest001', categoryId: cat.id, content: { qtype: 'randomsamatch', name: 'Match', text: '<p>Match</p>', choose: 3 } });

    const tagged = (await call('GET', `/api/categories/${cat.id}/pool?sub=0&exclude=&tags=cells`)).json;
    expect(tagged).toMatchObject({ ready: 1, tags: ['Cells', 'plants'] });
    expect((await call('GET', `/api/categories/${cat.id}/pool?sub=0&exclude=&qtype=shortanswer`)).json.ready).toBe(2);

    const doc = got.quiz.doc;
    doc.sections[0].pages = [{ id: 'p', slots: [
      { id: 's1', kind: 'question', entryId: 'rsmtest001' },
      { id: 'r1', kind: 'random', categoryId: cat.id, tags: ['cells'], maxMark: 1 },
      { id: 'r2', kind: 'random', categoryId: cat.id, tags: ['cells'], maxMark: 1 },
    ] }];
    await call('PUT', `/api/quizzes/${json.quiz.id}`, { doc, revision: got.quiz.revision });
    const check = (await call('GET', `/api/quizzes/${json.quiz.id}/export-check`)).json;
    expect(check.problems.map((p: { label: string; problems: string[] }) => [p.label, p.problems])).toEqual([
      ['1', ['tooFewShortAnswers']], // picks 3, only 2 short answers
      ['2', ['tooFewRandom']], // two draws tagged "cells", one question has it
    ]);

    const backup = new TextDecoder().decode((await call('GET', `/api/quizzes/${json.quiz.id}/export/mbz`)).bytes!);
    // the short answers go along with the random matching question, though no slot uses them
    expect(backup).toContain('<name>Oslo</name>');
    expect(backup).toContain('<qtype>randomsamatch</qtype>');
    // one id per tag name, and the slot's filter in the pre-4.3 form that Moodle 4.5 and 5.x both map on restore
    const tagId = backup.match(/<tag id="(\d+)">\s*<name>cells<\/name>/)![1];
    expect(backup).toContain(`"tags":["${tagId},cells"]`);
  });
});

describe('updating a quiz that is in Moodle', () => {
  it('reports what changed since the last download', async () => {
    const call = await signIn('author@example.test');
    const { json } = await call('POST', '/api/quizzes', { title: 'Changes' });
    const id = json.quiz.id;
    const got = (await call('GET', `/api/quizzes/${id}`)).json;
    const [cat] = (await call('GET', `/api/banks/${got.bank.id}/categories`)).json.categories;
    const tf = (name: string) => ({ qtype: 'truefalse', name, text: `<p>${name}</p>`, correct: true });
    const q1 = (await call('POST', '/api/questions', { categoryId: cat.id, content: tf('First') })).json.question.id;
    const doc = got.quiz.doc;
    doc.sections[0].pages = [{ id: 'p', slots: [{ id: 's1', kind: 'question', entryId: q1 }] }];
    await call('PUT', `/api/quizzes/${id}`, { doc, revision: got.quiz.revision });
    expect((await call('GET', `/api/quizzes/${id}/export-check`)).json.lastExport).toBe(null);

    expect((await call('GET', `/api/quizzes/${id}/export/mbz`)).status).toBe(200);
    expect((await call('GET', `/api/quizzes/${id}/export-check`)).json.lastExport).toMatchObject({ settings: [], added: [], edited: [], layoutChanged: false });

    // after the download: a setting, an edit (a new version, since v1 went to Moodle) and a new question
    await call('PUT', `/api/questions/${q1}`, { content: { ...tf('First'), text: '<p>First, edited</p>' } });
    const q2 = (await call('POST', '/api/questions', { categoryId: cat.id, content: tf('Second') })).json.question.id;
    doc.settings.timeLimitSeconds = 1200;
    doc.sections[0].pages[0].slots.push({ id: 's2', kind: 'question', entryId: q2 });
    await call('PUT', `/api/quizzes/${id}`, { doc, revision: got.quiz.revision + 1, title: 'Changes, again' });
    const changes = (await call('GET', `/api/quizzes/${id}/export-check`)).json.lastExport;
    expect(changes).toMatchObject({
      title: { from: 'Changes', to: 'Changes, again' },
      settings: [{ key: 'timeLimitSeconds', from: 0, to: 1200 }],
      added: ['Second'], removed: [], edited: ['First'], layoutChanged: true,
    });
  });
});

describe('Moodle XML import', () => {
  it('previews, then imports every type with categories, ID numbers, tags and images; a second import keeps ID numbers unique', async () => {
    const { appQuizMbz } = await import('./fixture');
    const { buildMoodleXml, sampleBundle } = await import('@quizby/moodle');
    const call = await signIn('author@example.test');
    const bank = (await call('POST', '/api/banks', { name: 'Imported' })).json.bank;
    const xml = new TextEncoder().encode((await appQuizMbz()).xml);

    const preview = await call('POST', `/api/banks/${bank.id}/import?dryRun=1`, xml, { 'content-type': 'application/xml' });
    expect(preview.status).toBe(200);
    expect(preview.json).toMatchObject({ dryRun: true, skipped: [], changed: [] });
    expect(preview.json.questions).toBeGreaterThanOrEqual(18);
    expect(preview.json.types).toMatchObject({ multichoice: 2, truefalse: 7, description: 1, numerical: 1, match: 1, essay: 1, randomsamatch: 1 });
    expect(preview.json.newCategories).toContain('Capitals');
    expect((await call('GET', `/api/banks/${bank.id}/questions`)).json.questions).toHaveLength(0); // nothing written

    const done = (await call('POST', `/api/banks/${bank.id}/import`, xml, { 'content-type': 'application/xml' })).json;
    expect(done.questions).toBe(preview.json.questions);
    const qs = (await call('GET', `/api/banks/${bank.id}/questions`)).json.questions as { idnumber: string | null; tags: string[]; content: { name: string; qtype: string } }[];
    expect(qs).toHaveLength(done.questions);
    expect(qs.find((q) => q.content.name === 'Gravity')).toMatchObject({ idnumber: 'BB-6', content: { qtype: 'numerical', unitMode: 'required' } });
    expect(qs.find((q) => q.content.name === 'Bacteria have a nucleus.')?.tags).toEqual(['cells']);
    const cats = (await call('GET', `/api/banks/${bank.id}/categories`)).json.categories.map((x: { name: string }) => x.name);
    expect(cats).toEqual(expect.arrayContaining(['Capitals', 'Default for Made in Quizby', 'Revision pool', 'Revision pool, part 2']));

    // the same file again: the questions come in, their ID numbers don't (they're taken in those categories)
    const again = (await call('POST', `/api/banks/${bank.id}/import`, xml, { 'content-type': 'application/xml' })).json;
    expect(again.newCategories).toEqual([]);
    expect(again.changed.filter((c: { message: string }) => /ID number/.test(c.message)).length).toBeGreaterThanOrEqual(8);

    // images in the question text come in as stored files the export can send back to Moodle
    const withImage = new TextEncoder().encode(buildMoodleXml(sampleBundle()));
    const img = (await call('POST', `/api/banks/${bank.id}/import`, withImage, { 'content-type': 'application/xml' })).json;
    expect(img.skipped).toEqual([]);
    const orange = (await call('GET', `/api/banks/${bank.id}/questions`)).json.questions.find((q: { content: { name: string } }) => q.content.name === 'Orange part');
    expect(orange.content.textFiles).toHaveLength(1);
    const file = await call('GET', `/api/media/${orange.content.textFiles[0].mediaId}`);
    expect(file.bytes!.length).toBe(1420);

    // not Moodle XML, or not yours
    expect((await call('POST', `/api/banks/${bank.id}/import`, new TextEncoder().encode('<html/>'))).status).toBe(400);
    const other = await signIn('other@example.test');
    expect((await other('POST', `/api/banks/${bank.id}/import`, xml)).status).toBe(404);
  });
});
