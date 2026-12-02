import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildMbz, buildMoodleXml, ExportError, sampleBundle } from './index';

/** Reads the stored (uncompressed) zips the writer makes. */
function unzip(buf: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 0;
  while (v.getUint32(p, true) === 0x04034b50) {
    const size = v.getUint32(p + 18, true);
    const nameLen = v.getUint16(p + 26, true);
    const extra = v.getUint16(p + 28, true);
    const name = new TextDecoder().decode(buf.subarray(p + 30, p + 30 + nameLen));
    const start = p + 30 + nameLen + extra;
    out.set(name, buf.subarray(start, start + size));
    p = start + size;
  }
  return out;
}
const text = (files: Map<string, Uint8Array>, name: string) => new TextDecoder().decode(files.get(name));

describe('quiz backup (.mbz)', async () => {
  const files = unzip(await buildMbz(sampleBundle(), 'fixture.mbz', 1795900000));
  const quiz = text(files, 'activities/quiz_1/quiz.xml');
  const questions = text(files, 'questions.xml');

  it('has every file a Moodle 4.5 quiz activity backup has', () => {
    for (const name of ['.ARCHIVE_INDEX', 'moodle_backup.xml', 'questions.xml', 'files.xml', 'gradebook.xml', 'roles.xml',
      'activities/quiz_1/quiz.xml', 'activities/quiz_1/module.xml', 'activities/quiz_1/inforef.xml', 'activities/quiz_1/grades.xml']) {
      expect(files.has(name), name).toBe(true);
    }
    expect(text(files, 'moodle_backup.xml')).toContain('<backup_release>4.5</backup_release>');
  });

  it('writes the settings in Moodle terms', () => {
    expect(quiz).toContain('<attempts_number>3</attempts_number>');
    expect(quiz).toContain('<preferredbehaviour>deferredfeedback</preferredbehaviour>');
    expect(quiz).toContain('<timelimit>1800</timelimit>');
    expect(quiz).toContain('<navmethod>sequential</navmethod>');
    expect(quiz).toContain('<grade>20.00000</grade>');
    expect(quiz).toContain('<sumgrades>7.00000</sumgrades>'); // 2 + 1 + 2 + 1 + 1
    // Review bits: during 0x10000, immediately 0x1000, later 0x100, after close 0x10
    expect(quiz).toContain('<reviewattempt>69904</reviewattempt>');
    expect(quiz).toContain('<reviewcorrectness>4368</reviewcorrectness>');
    expect(text(files, 'activities/quiz_1/grades.xml')).toContain('<gradepass>12.00000</gradepass>');
  });

  it('numbers slots and pages, and starts sections at the right slot', () => {
    const pages = [...quiz.matchAll(/<slot>(\d+)<\/slot>\s*<page>(\d+)<\/page>/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(pages).toEqual([[1, 1], [2, 2], [3, 3], [4, 4], [5, 4]]);
    expect([...quiz.matchAll(/<firstslot>(\d+)<\/firstslot>\s*<heading>([^<]*)</g)].map((m) => [m[1], m[2]])).toEqual([['1', 'Organelles'], ['4', 'Revision']]);
  });

  it('writes overall feedback as grade bands, the top one ending at grade + 1', () => {
    expect(quiz).toMatch(/<mingrade>14\.00000<\/mingrade>\s*<maxgrade>21\.00000<\/maxgrade>/);
    expect(quiz).toMatch(/<mingrade>0\.00000<\/mingrade>\s*<maxgrade>14\.00000<\/maxgrade>/);
  });

  it('numbers tags high, so Moodle 5.x maps a tag filter on a site whose first tags have low ids', async () => {
    const b = sampleBundle();
    const slot = b.quiz.sections[1].pages[0].slots[0];
    if (slot.kind !== 'random') throw new Error('expected a random slot');
    slot.tags = ['Week3'];
    const tagged = unzip(await buildMbz(b, 'fixture.mbz', 1795900000));
    expect(text(tagged, 'questions.xml')).toContain('<tag id="900000001">');
    expect(text(tagged, 'activities/quiz_1/quiz.xml')).toContain('900000001,week3');
  });

  it('keeps every question in the quiz context and points random slots at their category', () => {
    expect([...questions.matchAll(/<contextlevel>(\d+)<\/contextlevel>/g)].every((m) => m[1] === '70')).toBe(true);
    const sets = [...quiz.matchAll(/<filtercondition>([^<]+)<\/filtercondition>/g)].map((m) => JSON.parse(m[1].replace(/&quot;/g, '"')));
    expect(sets).toHaveLength(2);
    const poolId = /<question_category id="(\d+)">\s*<name>Revision pool<\/name>/.exec(questions)![1];
    expect(sets[0].filter.category.values).toEqual([Number(poolId)]);
  });

  it('stores each image once, by its SHA-1, and lists it with its question', () => {
    const list = text(files, 'files.xml');
    for (const [name, component, area] of [['cell.png', 'question', 'questiontext'], ['dd-background.png', 'qtype_ddimageortext', 'bgimage']]) {
      const row = new RegExp(`<contenthash>(\\w+)</contenthash>[\\s\\S]*?<component>${component}</component>\\s*<filearea>${area}</filearea>[\\s\\S]*?<filename>${name.replace('.', '\\.')}</filename>`).exec(list);
      expect(row, name).not.toBeNull();
      const hash = row![1];
      const data = files.get(`files/${hash.slice(0, 2)}/${hash}`)!;
      expect(createHash('sha1').update(data).digest('hex')).toBe(hash);
    }
  });

  it('writes question ID numbers, hints and tags', () => {
    expect(questions).toContain('<idnumber>CB-W3-01</idnumber>');
    expect(questions).toContain('<hint>&lt;p&gt;Think about where chlorophyll is.&lt;/p&gt;</hint>');
    expect(questions).toContain('<rawname>week3</rawname>');
  });

  it('refuses an export that would lose something, and says what', async () => {
    const b = sampleBundle();
    b.questions = b.questions.filter((q) => q.entryId !== 'mc2');
    await expect(buildMbz(b)).rejects.toThrow(new ExportError('Slot 2 points at a question that was not included.'));
    const c = sampleBundle();
    c.files.delete('img-cell');
    await expect(buildMbz(c)).rejects.toThrow('The file "cell.png" is missing.');
  });
});

describe('Moodle XML', () => {
  const xml = buildMoodleXml(sampleBundle());
  it('writes one category per bank category, then its questions', () => {
    expect([...xml.matchAll(/\$course\$\/top\/([^\]]+)\]\]/g)].map((m) => m[1])).toEqual(['Cell biology', 'Revision pool']);
    expect(xml.match(/<question type="(multichoice|truefalse|ddimageortext)">/g)).toHaveLength(6);
  });
  it('embeds images as base64 and keeps weights Moodle accepts', () => {
    expect(xml).toMatch(/<file name="cell\.png" path="\/" encoding="base64">iVBOR/);
    expect(xml).toContain('<answer fraction="100" format="html">');
  });
});

describe('Moodle XML import', () => {
  /** Content without the ids Quizby makes up (they are new on every import) and with files by name. */
  const comparable = (c: unknown) => JSON.parse(JSON.stringify(c, (k, v) => (k === 'id' || k === 'dragId' || k === 'mediaId' || k === 'textFiles' ? undefined : v)));

  it('reads back what Quizby writes: Quizby → XML → Quizby', async () => {
    const { parseMoodleXml } = await import('./index');
    const bundle = sampleBundle();
    const back = parseMoodleXml(buildMoodleXml(bundle));
    expect(back.skipped).toEqual([]);
    expect(back.changed).toEqual([]);
    expect(back.categories).toEqual([['Cell biology'], ['Revision pool']]);
    expect(back.questions).toHaveLength(bundle.questions.length);
    for (const q of bundle.questions) {
      const got = back.questions.find((x) => x.content.name === q.content.name)!;
      expect(comparable(got.content), q.content.name).toEqual(comparable(q.content));
      expect(got.idnumber).toBe(q.idnumber);
      expect(got.tags).toEqual(q.tags);
    }
    // the image in a question text comes back as a file of the same bytes
    const mc2 = back.questions.find((x) => x.content.name === 'Orange part')!;
    expect(mc2.files.map((f) => [f.name, f.data.length])).toEqual([['cell.png', 1420]]);
  });

  it('reports what it changes or leaves out, and refuses entity tricks', async () => {
    const { parseMoodleXml, ImportError } = await import('./index');
    const xml = `<?xml version="1.0"?><quiz>
      <question type="category"><category><text>$course$/top/Week 3/Cells</text></category></question>
      <question type="multichoice"><name><text>Odd weights</text></name><questiontext format="moodle_auto_format"><text>Pick
one</text></questiontext>
        <single>false</single><answer fraction="35"><text>A</text></answer><answer fraction="65"><text>B</text></answer></question>
      <question type="multianswer"><name><text>Cloze</text></name><questiontext format="html"><text>{1:SA:=x}</text></questiontext></question>
      <question type="shortanswer"><name><text>With a picture in feedback</text></name><questiontext format="html"><text>Q?</text></questiontext>
        <answer fraction="100"><text>yes</text><feedback format="html"><text><![CDATA[<p>See <img src="@@PLUGINFILE@@/x.png"></p>]]></text></feedback></answer></question>
    </quiz>`;
    const r = parseMoodleXml(xml);
    expect(r.categories).toEqual([['Week 3', 'Cells']]);
    expect(r.questions.map((q) => [q.content.name, q.path.join('/')])).toEqual([['Odd weights', 'Week 3/Cells'], ['With a picture in feedback', 'Week 3/Cells']]);
    expect(r.questions[0].content.text).toBe('<p>Pick<br>one</p>');
    expect(r.skipped.map((s) => s.question)).toEqual(['Cloze']);
    expect(r.changed.map((c) => c.question)).toEqual(['Odd weights', 'Odd weights', 'With a picture in feedback']);
    expect(() => parseMoodleXml('<!DOCTYPE x [<!ENTITY a "aaaa">]><quiz>&a;</quiz>')).toThrow(ImportError);
    expect(() => parseMoodleXml('<html><body>no</body></html>')).toThrow(/no <quiz>/);
  });
});

describe('text gaps, ordering and Cloze', () => {
  it("reads Moodle's own XML for the four types, and writes it back so it reads the same", async () => {
    const { readFileSync } = await import('node:fs');
    const { parseMoodleXml, buildMoodleXml } = await import('./index');
    const xml = readFileSync(new URL('./moodle-text-types.xml', import.meta.url), 'utf8');
    const r = parseMoodleXml(xml);
    expect(r.skipped).toEqual([]);
    expect(r.changed).toEqual([]);
    const byType = Object.fromEntries(r.questions.map((q) => [q.content.qtype, q.content]));
    expect(Object.keys(byType).sort()).toEqual(['ddwtos', 'gapselect', 'multianswer', 'ordering']);
    const cloze = byType.multianswer as Extract<typeof byType.multianswer, { qtype: 'multianswer' }>;
    expect(cloze.text).toContain('Denmark is {#1}.');
    expect(cloze.parts.map((p) => [p.kind, p.weight, p.answers.map((a) => [a.text, a.fraction])])).toEqual([
      ['shortanswer', 1, [['Copenhagen', 1], ['Kobenhavn', 0.5]]],
      ['multichoice', 2, [['nucleus', 1], ['ribosome', 0], ['vacuole', 0]]],
      ['numerical', 1, [['9.81', 1], ['10', 0.5]]],
    ]);
    expect(cloze.defaultMark).toBe(4);
    const ordering = byType.ordering as Extract<typeof byType.ordering, { qtype: 'ordering' }>;
    expect(ordering.items.map((i) => i.text)).toEqual(['Prophase', 'Metaphase', 'Anaphase', 'Telophase']);
    const dd = byType.ddwtos as Extract<typeof byType.ddwtos, { qtype: 'ddwtos' }>;
    expect(dd.choices.map((c) => [c.text, c.group, c.infinite])).toEqual([['photosynthesis', 1, false], ['chloroplasts', 2, false], ['respiration', 1, true]]);

    // Quizby → XML → Quizby keeps every field
    const again = parseMoodleXml(buildMoodleXml({
      title: 't', quiz: { format: 'quizby-quiz', version: 1, settings: {} as never, sections: [] }, files: new Map(),
      categories: [{ id: 'c', name: 'Main', parentId: null }],
      questions: r.questions.map((q, i) => ({ entryId: `e${i}`, categoryId: 'c', idnumber: null, tags: [], version: 1, content: q.content })),
    }));
    const strip = (c: unknown) => JSON.parse(JSON.stringify(c, (k, v) => (k === 'id' ? undefined : v)));
    expect(again.questions.map((q) => strip(q.content))).toEqual(r.questions.map((q) => strip(q.content)));
  });

  it("reads Moodle's own XML for both image types, and writes it back so it reads the same", async () => {
    const { readFileSync } = await import('node:fs');
    const { parseMoodleXml, buildMoodleXml } = await import('./index');
    const r = parseMoodleXml(readFileSync(new URL('./moodle-image-types.xml', import.meta.url), 'utf8'));
    expect(r.skipped).toEqual([]);
    expect(r.changed).toEqual([]);
    const byType = Object.fromEntries(r.questions.map((q) => [q.content.qtype, q.content]));
    expect(Object.keys(byType).sort()).toEqual(['ddimageortext', 'ddmarker']);
    const mk = byType.ddmarker as Extract<typeof byType.ddmarker, { qtype: 'ddmarker' }>;
    expect(mk.showMisplaced).toBe(true);
    expect(mk.markers.map((m) => [m.label, m.infinite, m.count])).toEqual([['Nucleus', false, 1], ['Wall', true, 1], ['Spare', false, 2]]);
    expect(mk.zones.map(({ id: _i, markerId, ...z }) => [mk.markers.findIndex((m) => m.id === markerId), z])).toEqual([
      [0, { shape: 'circle', x: 200, y: 130, r: 40 }],
      [1, { shape: 'rectangle', x: 0, y: 0, w: 400, h: 20 }],
      [1, { shape: 'polygon', points: [[0, 240], [40, 260], [0, 260]] }],
    ]);
    expect(mk.background?.filename).toBe('dd-background.png');

    // Quizby → XML → Quizby keeps every field, the picture included
    const files = new Map(r.questions.flatMap((q) => q.files.map((f) => [`file:${f.name}`, { data: f.data, mimetype: 'image/png', filename: f.name }] as const)));
    const again = parseMoodleXml(buildMoodleXml({
      title: 't', quiz: { format: 'quizby-quiz', version: 1, settings: {} as never, sections: [] }, files: files as never,
      categories: [{ id: 'c', name: 'Main', parentId: null }],
      questions: r.questions.map((q, i) => ({ entryId: `e${i}`, categoryId: 'c', idnumber: null, tags: [], version: 1, content: q.content })),
    }));
    const strip = (c: unknown) => JSON.parse(JSON.stringify(c, (k, v) => (k === 'id' || k === 'markerId' || k === 'dragId' ? undefined : v)));
    expect(again.questions.map((q) => strip(q.content))).toEqual(r.questions.map((q) => strip(q.content)));
    expect(again.questions[1].files[0].data).toEqual(r.questions[1].files[0].data);
  });

  it('reads zone coordinates as Moodle does, and finds points in them as Moodle does', async () => {
    const { parseZoneCoords, inZone, zoneCoords } = await import('@quizby/schema');
    expect(parseZoneCoords('circle', ' 10, 20 ; 5 ')).toEqual({ shape: 'circle', x: 10, y: 20, r: 5 });
    expect(parseZoneCoords('rectangle', '1.5,2;3,4')).toBeNull(); // Moodle wants whole numbers
    expect(parseZoneCoords('polygon', '0,0;10,0;10,10;0,0')).toEqual({ shape: 'polygon', points: [[0, 0], [10, 0], [10, 10]] });
    expect(parseZoneCoords('polygon', '0,0;10,0')).toBeNull();
    const tri = { id: 'z', markerId: 'm', shape: 'polygon' as const, points: [[0, 200], [60, 260], [0, 260]] as [number, number][] };
    expect(zoneCoords(tri)).toBe('0,200;60,260;0,260');
    expect([inZone(tri, 30, 230), inZone(tri, 31, 229), inZone(tri, 0, 260), inZone(tri, 10, 250)]).toEqual([true, false, true, true]);
  });

  it('writes Cloze codes the way Moodle reads them, escapes included', async () => {
    const { clozeCode, parseCloze } = await import('@quizby/schema');
    const part = { id: 'p', kind: 'shortanswer' as const, weight: 2, caseSensitive: true, display: 'dropdown' as const, shuffle: false,
      answers: [{ id: 'a', text: 'a~b}c', fraction: 1, feedback: 'yes # really', tolerance: 0 }, { id: 'b', text: 'x', fraction: 0.5, feedback: '', tolerance: 0 }] };
    const code = clozeCode(part);
    expect(code).toBe('{2:SHORTANSWER_C:=a\\~b\\}c#yes \\# really~%50%x}');
    const back = parseCloze(`Q: ${code}`);
    expect(back.text).toBe('Q: {#1}');
    expect(back.parts[0]).toMatchObject({ kind: 'shortanswer', caseSensitive: true, weight: 2, answers: [{ text: 'a~b}c', fraction: 1, feedback: 'yes # really' }, { text: 'x', fraction: 0.5 }] });
    expect(clozeCode({ ...part, kind: 'multichoice', display: 'vertical', shuffle: true, caseSensitive: false })).toMatch(/^\{2:MULTICHOICE_VS:/);
    expect(clozeCode({ ...part, kind: 'numerical', answers: [{ id: 'a', text: '9.81', fraction: 1, feedback: '', tolerance: 0.05 }] })).toBe('{2:NUMERICAL:=9.81:0.05}');
  });
});

describe('calculated types', () => {
  it("reads Moodle's own XML for the three calculated types, and writes it back so it reads the same", async () => {
    const { readFileSync } = await import('node:fs');
    const { parseMoodleXml } = await import('./index');
    const r = parseMoodleXml(readFileSync(new URL('./moodle-calc-types.xml', import.meta.url), 'utf8'));
    expect(r.skipped).toEqual([]);
    // Moodle's {b} was shared with the category; it comes in as the question's own
    expect(r.changed.map((c) => c.message)).toEqual([expect.stringContaining('{b}')]);
    const byType = Object.fromEntries(r.questions.map((q) => [q.content.qtype, q.content]));
    expect(Object.keys(byType).sort()).toEqual(['calculated', 'calculatedmulti', 'calculatedsimple']);
    const calc = byType.calculated as Extract<typeof byType.calculated, { qtype: 'calculated' }>;
    expect(calc.answers.map((a) => [a.formula, a.fraction, a.tolerance, a.toleranceType, a.format, a.length])).toEqual([
      ['2*({a}+{b})', 1, 0.01, 'relative', 'decimals', 2], ['{a}+{b}', 0.5, 0.01, 'relative', 'decimals', 2]]);
    expect(calc.wildcards.map((w) => [w.name, w.min, w.max, w.decimals, w.values])).toEqual([['a', 1, 10, 1, ['2.5', '7.1', '4.0']], ['b', 1, 10, 1, ['3.2', '1.9', '8.8']]]);
    // Moodle's 'no units' setting: the unit is in the text only
    expect([calc.unitMode, calc.units]).toEqual(['none', []]);
    expect(calc.hints.length).toBe(1);
    const simple = byType.calculatedsimple as Extract<typeof byType.calculatedsimple, { qtype: 'calculatedsimple' }>;
    expect(simple.answers.map((a) => [a.formula, a.tolerance, a.toleranceType, a.format, a.length])).toEqual([['{d}/{t}', 2, 'nominal', 'significant', 3]]);
    const multi = byType.calculatedmulti as Extract<typeof byType.calculatedmulti, { qtype: 'calculatedmulti' }>;
    expect(multi.choices.map((c) => [c.text, c.fraction])).toEqual([['{={x}*{x}}', 1], ['{={x}*2}', 0], ['{={x}+{x}+1}', 0]]);
    expect([multi.single, multi.correctFeedback]).toEqual([true, 'Right.']);

    const again = parseMoodleXml(buildMoodleXml({
      title: 't', quiz: { format: 'quizby-quiz', version: 1, settings: {} as never, sections: [] }, files: new Map(),
      categories: [{ id: 'c', name: 'Main', parentId: null }],
      questions: r.questions.map((q, i) => ({ entryId: `e${i}`, categoryId: 'c', idnumber: null, tags: [], version: 1, content: q.content })),
    }));
    expect(again.changed).toEqual([]);
    const strip = (c: unknown) => JSON.parse(JSON.stringify(c, (k, v) => (k === 'id' ? undefined : v)));
    expect(again.questions.map((q) => strip(q.content))).toEqual(r.questions.map((q) => strip(q.content)));
  });

  it('works out, prints and grades a variant as Moodle does', async () => {
    const { readFileSync } = await import('node:fs');
    const { parseMoodleXml } = await import('./index');
    const { filledQuestion, gradeResponse, rightAnswer, variantCount, questionProblems } = await import('@quizby/schema');
    const qs = parseMoodleXml(readFileSync(new URL('./moodle-calc-types.xml', import.meta.url), 'utf8')).questions.map((q) => q.content);
    const calc = qs.find((q) => q.qtype === 'calculated')!;
    if (calc.qtype !== 'calculated') throw new Error();
    expect(questionProblems(calc)).toEqual([]);
    expect(variantCount(calc)).toBe(3);
    // variant 3: a = 4.0, b = 8.8, perimeter 25.6
    expect(filledQuestion(calc, 3).text).toBe('<p>A rectangle is 4.0 cm by 8.8 cm. What is its perimeter?</p>');
    expect(rightAnswer(calc, 3)).toBe('25.60');
    const g = (text: string, variant = 3) => gradeResponse(calc, { qtype: 'calculated', variant, text });
    expect([g('25.6').fraction, g('25.85').fraction, g('25.86').fraction, g('12.8').fraction, g('25.6', 1).fraction]).toEqual([1, 1, 0, 0.5, 0]);
    const multi = qs.find((q) => q.qtype === 'calculatedmulti')!;
    if (multi.qtype !== 'calculatedmulti') throw new Error();
    expect(filledQuestion(multi, 2).choices.map((c) => c.text)).toEqual(['16.00', '8.00', '9.00']);
    expect(gradeResponse(multi, { qtype: 'calculatedmulti', variant: 2, choices: [multi.choices[0].id] }).fraction).toBe(1);
    const broken = { ...calc, answers: [{ ...calc.answers[0], formula: '{a}/({b}-8.8)' }] };
    expect(questionProblems(broken)).toEqual(['formulaFails']);
    expect(questionProblems({ ...calc, answers: [{ ...calc.answers[0], formula: 'system({a})' }] })).toEqual(['badFormula']);
    expect(questionProblems({ ...calc, answers: [{ ...calc.answers[0], formula: '{c}*2' }] })).toEqual(['unknownWildcard']);
  });
});
