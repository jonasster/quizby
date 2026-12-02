import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newQuestion, splitRightAnswers, textToHtml, withSlotList, type QuestionContent, type QuizDoc } from '@quizby/schema';
import { buildApp } from './app';
import { hashPassword } from './auth';
import { users } from './db';
import { openDb } from './db-node';
import { nodeDeps } from './node-deps';
import { localStorage } from './storage-node';

/**
 * A quiz made the way the editor makes one (through the API, with the editor's own question helpers),
 * exported as .mbz. The Moodle restore test restores it next to the hand-built fixture, so what a
 * teacher downloads from Quizby is what gets tested.
 */
/** How the fixture reaches a server: a request function plus an author account on it. */
export interface FixtureTarget {
  request: (url: string, init: RequestInit) => Promise<Response>;
  email: string;
  password: string;
}

/** An in-memory server with one author, the default target. */
async function memoryTarget(storageDir: string): Promise<FixtureTarget> {
  const db = await openDb(':memory:');
  const password = 'fixture-password-123';
  await db.insert(users).values({ id: 'u1', email: 'fixture@example.test', name: 'Fixture', role: 'author', passwordHash: await hashPassword(password), createdAt: Date.now() });
  const deps = nodeDeps(db, localStorage(storageDir));
  const app = buildApp(async (c, next) => {
    c.set('db', deps.db);
    c.set('storage', deps.storage);
    c.set('config', deps.config);
    await next();
  });
  return { request: async (url, init) => app.request(url, init), email: 'fixture@example.test', password };
}

/** Pass a target to build the same quiz on a running server (a local Worker, a deployed copy). */
export async function appQuizMbz(target?: FixtureTarget): Promise<{ mbz: Uint8Array; xml: string; title: string; contents: Record<string, QuestionContent> }> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quizby-fixture-'));
  try {
    const { request, email, password } = target ?? (await memoryTarget(tmp));
    const login = await request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    if (!login.ok) throw new Error(`login: ${login.status} ${await login.text()}`);
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await request(url, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
      return r;
    };

    const title = 'Made in Quizby';
    const { quiz } = await (await call('POST', '/api/quizzes', { title })).json();
    const got = await (await call('GET', `/api/quizzes/${quiz.id}`)).json();
    const [category] = (await (await call('GET', `/api/banks/${got.bank.id}/categories`)).json()).categories;

    const mc = newQuestion('multichoice', 'Organelle') as Extract<QuestionContent, { qtype: 'multichoice' }>;
    Object.assign(mc, {
      text: textToHtml('Which organelle carries out photosynthesis?'),
      generalFeedback: textToHtml('Chloroplasts hold the chlorophyll.'),
      correctFeedback: textToHtml('Right.'), incorrectFeedback: textToHtml('Not quite.'),
      hints: [textToHtml('Think about where chlorophyll is.')],
    });
    mc.choices = mc.choices.map((c, i) => ({ ...c, text: ['Chloroplast', 'Mitochondrion', 'Nucleus'][i], feedback: i ? '' : textToHtml('Yes: the green one.') }));

    const multi = newQuestion('multichoice', 'Plant cell parts') as Extract<QuestionContent, { qtype: 'multichoice' }>;
    multi.text = textToHtml('Which of these do plant cells have?');
    multi.single = false;
    multi.numbering = 'ABCD';
    // two hints: three tries in interactive mode, so the grading comparison can check penalties
    multi.hints = [textToHtml('Plants are cells too.'), textToHtml('Three of them.')];
    multi.choices = splitRightAnswers(
      [...multi.choices, { id: 'extra', text: '', fraction: 0, feedback: '' }].map((c, i) => ({ ...c, text: ['Cell wall', 'Chloroplasts', 'Cell membrane', 'A skeleton'][i] })),
      [true, true, true, false],
    ).map((c, i) => (i === 3 ? { ...c, fraction: -0.5 } : c));

    const tf = newQuestion('truefalse', 'Animal cell wall');
    Object.assign(tf, { text: textToHtml('Animal cells have a cell wall.'), correct: false, defaultMark: 2, feedbackTrue: textToHtml('No: only plant cells do.') });

    const info = newQuestion('description', 'Before you start');
    info.text = textToHtml('Answer every question. Questions 4 and 5 need numbers and words.');

    const sa = newQuestion('shortanswer', 'Powerhouse') as Extract<QuestionContent, { qtype: 'shortanswer' }>;
    sa.text = textToHtml('Which organelle is the powerhouse of the cell?');
    sa.hints = [textToHtml('It makes energy.'), textToHtml('It starts with m.')];
    sa.answers = [
      { id: 'sa1', text: 'mitochondrion', fraction: 1, feedback: textToHtml('Yes.') },
      { id: 'sa2', text: 'mitochondria', fraction: 1, feedback: '' },
      { id: 'sa3', text: '*', fraction: 0, feedback: textToHtml('No: think energy.') },
    ];

    const num = newQuestion('numerical', 'Gravity') as Extract<QuestionContent, { qtype: 'numerical' }>;
    Object.assign(num, {
      text: textToHtml('What is g on Earth? Give a unit.'),
      answers: [{ id: 'n1', value: '9,81', tolerance: 0.05, fraction: 1, feedback: '' }, { id: 'n2', value: '10', tolerance: 0, fraction: 0.5, feedback: textToHtml('Close.') }],
      unitMode: 'required', unitPenalty: 0.2, hints: [textToHtml('About ten.'), textToHtml('Give a unit.')],
      units: [{ id: 'u1', name: 'm/s²', multiplier: 1 }, { id: 'u2', name: 'cm/s²', multiplier: 100 }],
    });

    const match = newQuestion('match', 'Organelle jobs') as Extract<QuestionContent, { qtype: 'match' }>;
    match.text = textToHtml('Match each organelle to its job.');
    match.hints = [textToHtml('The nucleus holds something.'), textToHtml('Green means light.')];
    match.pairs = [['Nucleus', 'Holds the DNA'], ['Ribosome', 'Makes proteins'], ['Chloroplast', 'Photosynthesis'], ['', 'Digests food']]
      .map(([q, a], i) => ({ id: `m${i}`, text: q ? textToHtml(q) : '', answer: a, extra: !q }));

    const essay = newQuestion('essay', 'Osmosis') as Extract<QuestionContent, { qtype: 'essay' }>;
    Object.assign(essay, { text: textToHtml('Explain osmosis in your own words.'), defaultMark: 3, minWords: 20, maxWords: 200, graderInfo: textToHtml('Water across a membrane.'), template: textToHtml('Osmosis is …') });

    const ids = ['mcorganel1', 'mcplantpart', 'tfanimalwl', 'dsbefore01', 'sapower001', 'nmgravity1', 'mtorganel1', 'esosmosis1'];
    const contents = [mc, multi, tf, info, sa, num, match, essay];
    const contentsList: QuestionContent[] = [...contents];
    for (let i = 0; i < ids.length; i++) {
      await call('POST', '/api/questions', { id: ids[i], categoryId: category.id, idnumber: `BB-${i + 1}`, tags: [], content: contents[i] });
    }

    // A shared bank the quiz reuses: one fixed question, and two random draws from a pool with a subcategory.
    // The pool also holds a draft, which Moodle must not get to draw.
    const { bank: shared } = await (await call('POST', '/api/banks', { name: 'Biology shared' })).json();
    const [sharedTop] = (await (await call('GET', `/api/banks/${shared.id}/categories`)).json()).categories;
    const { category: pool } = await (await call('POST', `/api/banks/${shared.id}/categories`, { name: 'Revision pool', parentId: sharedTop.id })).json();
    const { category: poolSub } = await (await call('POST', `/api/banks/${shared.id}/categories`, { name: 'Revision pool, part 2', parentId: pool.id })).json();
    const tfq = (text: string, correct: boolean) => ({ ...newQuestion('truefalse', text), text: textToHtml(text), correct });
    await call('POST', '/api/questions', { id: 'shreused01', categoryId: sharedTop.id, idnumber: 'SH-1', content: tfq('Cells divide by mitosis.', true) });
    await call('POST', '/api/questions', { categoryId: pool.id, tags: ['cells'], content: tfq('Bacteria have a nucleus.', false) });
    await call('POST', '/api/questions', { categoryId: pool.id, tags: ['Cells', 'plants'], content: tfq('Plant cells have chloroplasts.', true) });
    // enough "cells" questions that the tag draw never runs dry after the two untagged draws
    await call('POST', '/api/questions', { categoryId: pool.id, tags: ['cells'], content: tfq('Red blood cells have no nucleus.', true) });
    await call('POST', '/api/questions', { categoryId: pool.id, tags: ['cells'], content: tfq('All cells have a cell wall.', false) });

    // Random short-answer matching: picks 3 of the short answers in its own category, which no slot uses.
    const { category: capitals } = await (await call('POST', `/api/banks/${got.bank.id}/categories`, { name: 'Capitals', parentId: null })).json();
    const saq = (q: string, a: string) => ({ ...newQuestion('shortanswer', q), text: textToHtml(q), answers: [{ id: 'a', text: a, fraction: 1, feedback: '' }] });
    for (const [q, a] of [['Capital of Denmark?', 'Copenhagen'], ['Capital of Norway?', 'Oslo'], ['Capital of Sweden?', 'Stockholm']]) {
      await call('POST', '/api/questions', { categoryId: capitals.id, content: saq(q, a) });
    }
    const rsm = { ...newQuestion('randomsamatch', 'Match the capitals'), text: textToHtml('Match each question to its answer.'), choose: 3 };
    await call('POST', '/api/questions', { id: 'rsmcapital', categoryId: capitals.id, idnumber: 'RSM-1', content: rsm });

    // Pass 9: gaps, ordering and Cloze, each with two hints (three tries in interactive mode)
    const hints = [textToHtml('Look again.'), textToHtml('Nearly there.')];
    const gap = { ...newQuestion('gapselect', 'Select words'), text: textToHtml('The [[1]] holds the DNA and the [[2]] makes proteins.'), hints,
      choices: [{ id: 'g1', text: 'nucleus', group: 1 }, { id: 'g2', text: 'ribosome', group: 1 }, { id: 'g3', text: 'vacuole', group: 1 }] };
    const drag = { ...newQuestion('ddwtos', 'Drag words'), text: textToHtml('Plants make sugar by [[1]] in their [[2]].'), hints,
      choices: [{ id: 'd1', text: 'photosynthesis', group: 1, infinite: false }, { id: 'd2', text: 'chloroplasts', group: 2, infinite: false }, { id: 'd3', text: 'respiration', group: 1, infinite: true }, { id: 'd4', text: 'roots', group: 2, infinite: false }] };
    const items = ['Prophase', 'Metaphase', 'Anaphase', 'Telophase'].map((t, i) => ({ id: `o${i}`, text: textToHtml(t) }));
    const order = { ...newQuestion('ordering', 'Order mitosis'), text: textToHtml('Put the phases of mitosis in order.'), hints, items, grading: 'ABSOLUTE_POSITION' };
    const order2 = { ...newQuestion('ordering', 'Order by subset'), text: textToHtml('The same phases, graded by the longest run in order.'), hints, items: items.map((x) => ({ ...x, id: `s${x.id}` })), grading: 'LONGEST_ORDERED_SUBSET' };
    const cloze = {
      ...newQuestion('multianswer', 'Cloze'), hints, defaultMark: 5,
      text: textToHtml('The capital of Denmark is {#1}. DNA is kept in the {#2}. g is {#3} m/s². Organelles: {#4}'),
      parts: [
        { id: 'c1', kind: 'shortanswer', weight: 1, answers: [{ id: 'a1', text: 'Copenhagen', fraction: 1 }, { id: 'a2', text: 'Kobenhavn', fraction: 0.5, feedback: 'Nearly' }] },
        { id: 'c2', kind: 'multichoice', weight: 2, display: 'dropdown', answers: [{ id: 'b1', text: 'nucleus', fraction: 1, feedback: 'Yes' }, { id: 'b2', text: 'ribosome', fraction: 0 }, { id: 'b3', text: 'vacuole', fraction: 0 }] },
        { id: 'c3', kind: 'numerical', weight: 1, answers: [{ id: 'n1', text: '9.81', fraction: 1, tolerance: 0.05 }, { id: 'n2', text: '10', fraction: 0.5 }] },
        { id: 'c4', kind: 'multiresponse', weight: 1, display: 'vertical', answers: [{ id: 'r1', text: 'Nucleus', fraction: 0.5 }, { id: 'r2', text: 'Ribosome', fraction: 0.5 }, { id: 'r3', text: 'Cytoplasm', fraction: -0.5 }] },
      ],
    };
    const textIds = ['gapselect01', 'ddwtos0001', 'ordering01', 'ordering02', 'cloze00001'];
    const textContents = [gap, drag, order, order2, cloze];
    for (let i = 0; i < textIds.length; i++) {
      const res = await call('POST', '/api/questions', { id: textIds[i], categoryId: category.id, idnumber: `TX-${i + 1}`, content: textContents[i] });
      void res;
    }
    // Pass 10: image questions on the test picture (400 × 260), uploaded as the editor does
    const png = fs.readFileSync(path.join(import.meta.dirname, '../../../spike/mbz/assets/dd-background.png'));
    const up = await request(`/api/banks/${got.bank.id}/media`, { method: 'POST', headers: { cookie, 'content-type': 'image/png', 'x-filename': 'cell-picture.png' }, body: png });
    if (!up.ok) throw new Error(`upload: ${up.status} ${await up.text()}`);
    const { media: pic } = await up.json();
    const background = { mediaId: pic.id, filename: pic.filename };
    const ddi = { ...newQuestion('ddimageortext', 'Label image'), text: textToHtml('Drag the labels onto the picture.'), hints, background,
      drags: [{ id: 'l1', label: 'Nucleus', group: 1 }, { id: 'l2', label: 'Membrane', group: 1, infinite: true }, { id: 'l3', label: 'Wall', group: 1 }],
      drops: [{ id: 'z1', x: 150, y: 100, dragId: 'l1', label: 'centre' }, { id: 'z2', x: 20, y: 20, dragId: 'l2', label: 'edge' }, { id: 'z3', x: 300, y: 20, dragId: 'l2', label: 'top right' }] };
    const ddm = { ...newQuestion('ddmarker', 'Mark image'), text: textToHtml('Put the markers on the parts.'), hints, background, showMisplaced: true,
      markers: [{ id: 'm1', label: 'Nucleus', count: 1 }, { id: 'm2', label: 'Wall', infinite: true }, { id: 'm3', label: 'Spare', count: 2 }],
      zones: [
        { id: 'k1', markerId: 'm1', shape: 'circle', x: 200, y: 130, r: 40 },
        { id: 'k2', markerId: 'm2', shape: 'rectangle', x: 0, y: 0, w: 400, h: 20 },
        { id: 'k3', markerId: 'm2', shape: 'polygon', points: [[0, 200], [60, 260], [0, 260]] },
      ] };
    await call('POST', '/api/questions', { id: 'ddimage001', categoryId: category.id, idnumber: 'IM-1', content: ddi });
    await call('POST', '/api/questions', { id: 'ddmarker01', categoryId: category.id, idnumber: 'IM-2', content: ddm });
    textIds.push('ddimage001', 'ddmarker01');
    // Pass 11: the calculated types, three variants each
    const wild = (id: string, name: string, values: string[], decimals = 1) => ({ id, name, min: 1, max: 10, decimals, distribution: 'uniform' as const, values });
    const calc = { ...newQuestion('calculated', 'Perimeter'), text: textToHtml('A rectangle is {a} cm by {b} cm. What is its perimeter?'), hints,
      answers: [
        { id: 'c1', formula: '2*({a}+{b})', fraction: 1, feedback: textToHtml('Yes: {=2*({a}+{b})} cm.'), tolerance: 0.01, toleranceType: 'relative', format: 'decimals', length: 2 },
        { id: 'c2', formula: '{a}+{b}', fraction: 0.5, feedback: textToHtml('That is half of it.'), tolerance: 0.05, toleranceType: 'geometric', format: 'significant', length: 3 },
      ],
      unitMode: 'required', unitPenalty: 0.2, units: [{ id: 'u1', name: 'cm', multiplier: 1 }, { id: 'u2', name: 'mm', multiplier: 10 }],
      wildcards: [wild('w1', 'a', ['2.5', '7.1', '4.0']), wild('w2', 'b', ['3.2', '1.9', '8.8'])] };
    const simple = { ...newQuestion('calculatedsimple', 'Speed'), text: textToHtml('A car drives {d} km in {t} hours. How fast does it go, in km/h?'), hints,
      answers: [{ id: 's1', formula: '{d}/{t}', fraction: 1, feedback: '', tolerance: 2, toleranceType: 'nominal', format: 'significant', length: 3 }],
      wildcards: [{ ...wild('w3', 'd', ['120', '95', '210'], 0), min: 50, max: 250 }, { ...wild('w4', 't', ['1.5', '2.0', '3.5']), max: 4 }] };
    const cmulti = { ...newQuestion('calculatedmulti', 'Square'), text: textToHtml('What is {x} squared?'), hints,
      choices: [
        { id: 'm1', text: '{={x}*{x}}', fraction: 1, feedback: textToHtml('Yes.'), format: 'decimals', length: 0 },
        { id: 'm2', text: '{={x}*2}', fraction: 0, feedback: textToHtml('That doubles it.'), format: 'decimals', length: 0 },
        { id: 'm3', text: '{={x}+{x}+1}', fraction: 0, feedback: '', format: 'decimals', length: 0 },
      ],
      wildcards: [{ ...wild('w5', 'x', ['3', '4', '5'], 0), min: 2, max: 9 }] };
    await call('POST', '/api/questions', { id: 'calcul0001', categoryId: category.id, idnumber: 'CA-1', content: calc });
    await call('POST', '/api/questions', { id: 'calcsimp01', categoryId: category.id, idnumber: 'CA-2', content: simple });
    await call('POST', '/api/questions', { id: 'calcmult01', categoryId: category.id, idnumber: 'CA-3', content: cmulti });
    textIds.push('calcul0001', 'calcsimp01', 'calcmult01');
    // read them back as the server stored them (defaults filled in), for the grading comparison
    for (const id of textIds) contentsList.push((await (await call('GET', `/api/questions/${id}`)).json()).versions[0].content);
    await call('POST', '/api/questions', { categoryId: poolSub.id, content: tfq('Mitochondria have their own DNA.', true) });
    await call('POST', '/api/questions', { categoryId: poolSub.id, status: 'draft', content: tfq('Draft: not for students.', true) });

    const fixedSlots = ids.map((entryId, i) => ({
      slot: { id: `slot${i}`, kind: 'question' as const, entryId, version: 'latest' as const, maxMark: null, requirePrevious: false },
      newPage: i === 2 || i === 3,
    }));
    const doc: QuizDoc = withSlotList(got.quiz.doc, [
      ...fixedSlots,
      // a second section from here: its own heading, shuffled, and (with gradeItemPerSection) its own grade item
      { slot: { id: 'slotshared', kind: 'question', entryId: 'shreused01', version: 'latest', maxMark: null, requirePrevious: false }, newPage: true,
        section: { id: 'secshared', heading: 'From the shared bank', shuffle: true } },
      ...[1, 2].map((n) => ({ slot: { id: `slotrandom${n}`, kind: 'random' as const, categoryId: pool.id, includeSubcategories: true, tags: [], maxMark: 1 }, newPage: false })),
      // one more draw, only from pool questions tagged "cells"
      { slot: { id: 'slotrandomtag', kind: 'random', categoryId: pool.id, includeSubcategories: false, tags: ['cells'], maxMark: 1 }, newPage: true },
      { slot: { id: 'slotrsm', kind: 'question', entryId: 'rsmcapital', version: 'latest', maxMark: null, requirePrevious: false }, newPage: false },
      // pass 9 types on a page of their own
      ...['gapselect01', 'ddwtos0001', 'ordering01', 'ordering02', 'cloze00001'].map((entryId, i) => ({
        slot: { id: `slottext${i}`, kind: 'question' as const, entryId, version: 'latest' as const, maxMark: null, requirePrevious: false }, newPage: i === 0,
      })),
      // pass 10 image questions, a page each
      ...['ddimage001', 'ddmarker01'].map((entryId, i) => ({
        slot: { id: `slotimage${i}`, kind: 'question' as const, entryId, version: 'latest' as const, maxMark: null, requirePrevious: false }, newPage: true,
      })),
      // pass 11 calculated types on one page
      ...['calcul0001', 'calcsimp01', 'calcmult01'].map((entryId, i) => ({
        slot: { id: `slotcalc${i}`, kind: 'question' as const, entryId, version: 'latest' as const, maxMark: null, requirePrevious: false }, newPage: i === 0,
      })),
    ]);
    doc.sections[0].heading = 'Cells';
    // every setting in scope, set to something other than Moodle's default (pass 6)
    doc.settings = {
      ...doc.settings, attempts: 2, maxGrade: 10, gradeToPass: 6, behaviour: 'interactive', gradeMethod: 'average',
      openAt: 1767225600, closeAt: 1924992000, dueAt: 1893456000, // 2026-01-01, 2031-01-01; due 2030-01-01
      timeLimitSeconds: 1800, whenTimeExpires: 'graceperiod', gracePeriodSeconds: 300,
      shuffleAnswers: false, canRedoQuestions: false, eachAttemptBuildsOnLast: true,
      password: 'Quizby', delay1Seconds: 600, delay2Seconds: 1200,
      gradeItemPerSection: true,
      completion: { mode: 'auto', receiveGrade: true, passGrade: true, attemptsExhausted: true, minAttempts: 1 },
      overallFeedback: [{ fromPercent: 60, text: textToHtml('Passed.') }, { fromPercent: 0, text: textToHtml('Try again.') }],
      review: {
        ...doc.settings.review,
        rightAnswer: { during: false, immediately: false, later: false, afterClose: true },
        generalFeedback: { during: false, immediately: true, later: false, afterClose: true },
      },
    };
    await call('PUT', `/api/quizzes/${quiz.id}`, { doc, revision: got.quiz.revision, title });

    const mbz = new Uint8Array(await (await call('GET', `/api/quizzes/${quiz.id}/export/mbz`)).arrayBuffer());
    const xml = await (await call('GET', `/api/quizzes/${quiz.id}/export/xml`)).text();
    return { mbz, xml, title, contents: Object.fromEntries(contentsList.map((c) => [c.name, c])) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Moodle's own XML export, brought into Quizby and sent back to Moodle as a quiz: every question Quizby took goes in
 * a slot, in the file's order. The import report comes back too, so the test can check what was left out.
 */
export async function importedQuizMbz(xml: string): Promise<{ mbz: Uint8Array; report: { questions: number; skipped: { question: string }[]; changed: { question: string; message: string }[] } }> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quizby-import-'));
  try {
    const db = await openDb(':memory:');
    const password = 'fixture-password-123';
    await db.insert(users).values({ id: 'u1', email: 'fixture@example.test', name: 'Fixture', role: 'author', passwordHash: await hashPassword(password), createdAt: Date.now() });
    const deps = nodeDeps(db, localStorage(tmp));
    const app = buildApp(async (c, next) => { c.set('db', deps.db); c.set('storage', deps.storage); c.set('config', deps.config); await next(); });
    const login = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'fixture@example.test', password }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const call = async (method: string, url: string, body?: unknown, raw = false) => {
      const r = await app.request(url, { method, headers: { cookie, 'content-type': raw ? 'application/xml' : 'application/json' }, body: body === undefined ? undefined : raw ? (body as string) : JSON.stringify(body) });
      if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
      return r;
    };
    const title = "Moodle's own export";
    const { quiz } = await (await call('POST', '/api/quizzes', { title })).json();
    const got = await (await call('GET', `/api/quizzes/${quiz.id}`)).json();
    const report = await (await call('POST', `/api/banks/${got.bank.id}/import`, xml, true)).json();
    const { questions } = await (await call('GET', `/api/banks/${got.bank.id}/questions`)).json();
    const order = [...xml.matchAll(/<question type="(?!category)[^"]+">\s*<name>\s*<text>([^<]*)<\/text>/g)].map((m) => m[1]);
    const inOrder = order.flatMap((name) => questions.filter((q: { content: { name: string } }) => q.content.name === name));
    const doc: QuizDoc = withSlotList(got.quiz.doc, inOrder.map((q: { id: string }, i: number) => ({
      slot: { id: `slot${i}`, kind: 'question', entryId: q.id, version: 'latest', maxMark: null, requirePrevious: false }, newPage: i > 0,
    })));
    doc.settings = { ...doc.settings, maxGrade: 10, gradeToPass: 5 };
    await call('PUT', `/api/quizzes/${quiz.id}`, { doc, revision: got.quiz.revision, title });
    const mbz = new Uint8Array(await (await call('GET', `/api/quizzes/${quiz.id}/export/mbz`)).arrayBuffer());
    return { mbz, report };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
