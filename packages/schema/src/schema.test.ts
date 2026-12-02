import { describe, expect, it } from 'vitest';
import { flattenSlots, isMoodleFraction, nearestMoodleFraction, newQuiz, parseQuiz, QuestionContent, questionProblems, QuizValidationError, htmlToText, moveSlot, removeSlot, newQuestion, slotList, splitRightAnswers, textToHtml, withSlotList } from './index';

describe('Moodle weights', () => {
  it('accepts the weights Moodle accepts and nothing else', () => {
    expect(isMoodleFraction(1)).toBe(true);
    expect(isMoodleFraction(0.3333333)).toBe(true);
    expect(isMoodleFraction(-0.5)).toBe(true);
    expect(isMoodleFraction(0.35)).toBe(false);
    expect(nearestMoodleFraction(0.35)).toBeCloseTo(0.33333, 4);
  });

  it('refuses a choice worth a weight Moodle would reject', () => {
    const r = QuestionContent.safeParse({
      qtype: 'multichoice', name: 'q', text: '<p>?</p>',
      choices: [{ id: 'a', text: 'A', fraction: 1 }, { id: 'b', text: 'B', fraction: 0.35 }],
    });
    expect(r.success).toBe(false);
  });
});

describe('questions', () => {
  it('fills in defaults the way Moodle would', () => {
    const q = QuestionContent.parse({ qtype: 'truefalse', name: 'TF', text: '<p>Cells have DNA.</p>', correct: true });
    expect(q).toMatchObject({ defaultMark: 1, generalFeedback: '', hints: [] });
  });

  it('reports problems a teacher should fix', () => {
    const q = QuestionContent.parse({
      qtype: 'multichoice', name: 'q', text: '', single: true,
      choices: [{ id: 'a', text: 'A', fraction: 0.5 }, { id: 'b', text: 'B', fraction: 0 }],
    });
    expect(questionProblems(q)).toEqual(['noText', 'notFull']);
  });

  it('checks that several right answers add up to 100 %', () => {
    const q = QuestionContent.parse({
      qtype: 'multichoice', name: 'q', text: '<p>?</p>', single: false,
      choices: [{ id: 'a', text: 'A', fraction: 0.5 }, { id: 'b', text: 'B', fraction: 0.25 }, { id: 'c', text: 'C', fraction: 0 }],
    });
    expect(questionProblems(q)).toEqual(['notHundred']);
  });
});

describe('quizzes', () => {
  it('starts as one section with one empty page and Moodle-like settings', () => {
    const q = newQuiz();
    expect(q.sections).toHaveLength(1);
    expect(q.settings).toMatchObject({ maxGrade: 10, attempts: 0, behaviour: 'deferredfeedback', navigation: 'free' });
  });

  it('numbers slots and pages across sections as Moodle does', () => {
    const q = parseQuiz({
      format: 'quizby-quiz', version: 1, settings: {},
      sections: [
        { id: 's1', heading: 'One', pages: [{ id: 'p1', slots: [{ id: 'a', kind: 'question', entryId: 'e1' }, { id: 'b', kind: 'question', entryId: 'e2' }] }] },
        { id: 's2', heading: 'Two', pages: [{ id: 'p2', slots: [{ id: 'c', kind: 'random', categoryId: 'c1' }] }, { id: 'p3', slots: [{ id: 'd', kind: 'question', entryId: 'e3' }] }] },
      ],
    });
    expect(flattenSlots(q).map((s) => [s.number, s.page, s.section.id, s.firstInSection])).toEqual([
      [1, 1, 's1', true], [2, 1, 's1', false], [3, 2, 's2', true], [4, 3, 's2', false],
    ]);
  });

  it('refuses a document that is not a Quizby quiz', () => {
    expect(() => parseQuiz({ format: 'something', sections: [] })).toThrow(QuizValidationError);
  });

  it('reads a quiz saved before the rename as a Quizby quiz', () => {
    const old = { ...newQuiz(), format: 'benbur-quiz' };
    expect(parseQuiz(old).format).toBe('quizby-quiz');
    expect(parseQuiz({ ...newQuiz(), format: 'quiddle-quiz' }).format).toBe('quizby-quiz');
  });
});

describe('authoring helpers', () => {
  it('round-trips plain text through HTML', () => {
    const text = 'Which is <bigger>?\nA & B\n\nPick one.';
    expect(textToHtml(text)).toBe('<p>Which is &lt;bigger&gt;?<br>A &amp; B</p><p>Pick one.</p>');
    expect(htmlToText(textToHtml(text))).toBe(text);
  });

  it('splits several right answers into weights Moodle accepts', () => {
    const q = newQuestion('multichoice', 'q');
    if (q.qtype !== 'multichoice') throw new Error();
    const split = splitRightAnswers(q.choices, [true, true, true]);
    expect(split.map((c) => c.fraction)).toEqual([0.3333333, 0.3333333, 0.3333333]);
    expect(QuestionContent.safeParse({ ...q, single: false, choices: split }).success).toBe(true);
  });

  it('keeps page breaks with their slots when the quiz is reordered', () => {
    const slot = (id: string) => ({ id, kind: 'question' as const, entryId: id, version: 'latest' as const, maxMark: null, requirePrevious: false });
    let doc = withSlotList(newQuiz(), [{ slot: slot('a'), newPage: false }, { slot: slot('b'), newPage: true }, { slot: slot('c'), newPage: false }]);
    expect(flattenSlots(doc).map((s) => `${s.slot.id}${s.page}`)).toEqual(['a1', 'b2', 'c2']);
    doc = withSlotList(doc, moveSlot(slotList(doc), 2, 0));
    expect(flattenSlots(doc).map((s) => `${s.slot.id}${s.page}`)).toEqual(['c1', 'a1', 'b2']);
    expect(parseQuiz(doc)).toEqual(doc);
  });
});

describe('everyday types', () => {
  it('checks numbers, pairs and word limits', () => {
    const num = QuestionContent.parse({ qtype: 'numerical', name: 'n', text: '<p>?</p>', answers: [{ id: 'a', value: '9,81', fraction: 1 }, { id: 'b', value: 'ten', fraction: 0.5 }] });
    expect(questionProblems(num)).toEqual(['badNumber']);
    const units = QuestionContent.parse({ ...num, answers: [{ id: 'a', value: '1e3', fraction: 1 }], unitMode: 'required', units: [{ id: 'u', name: '', multiplier: 1 }] });
    expect(questionProblems(units)).toEqual(['unitName']);
    const match = QuestionContent.parse({ qtype: 'match', name: 'm', text: '<p>?</p>', pairs: [{ id: 'a', text: '<p>A</p>', answer: '1' }, { id: 'b', text: '<p>B</p>', answer: '' }, { id: 'c', text: '', answer: 'x', extra: true }] });
    expect(questionProblems(match)).toEqual(['tooFewPairs', 'emptyPair']);
    const essay = QuestionContent.parse({ qtype: 'essay', name: 'e', text: '<p>?</p>', minWords: 300, maxWords: 100 });
    expect(questionProblems(essay)).toEqual(['wordLimits']);
    expect(QuestionContent.safeParse({ qtype: 'shortanswer', name: 's', text: 'x', answers: [{ id: 'a', text: 'x', fraction: -0.5 }] }).success).toBe(false);
  });
});

describe('sections', () => {
  const slot = (id: string) => ({ id, kind: 'question' as const, entryId: id, version: 'latest' as const, maxMark: null, requirePrevious: false });
  it('keeps headings in place when questions move, and starts each section on a new page', () => {
    let doc = withSlotList(newQuiz(), [
      { slot: slot('a'), newPage: false }, { slot: slot('b'), newPage: false },
      { slot: slot('c'), newPage: false, section: { id: 's2', heading: 'Part two', shuffle: true } }, { slot: slot('d'), newPage: false },
    ]);
    expect(doc.sections.map((s) => [s.heading, s.shuffle, s.pages.flatMap((p) => p.slots.map((x) => x.id)).join('')])).toEqual([['', false, 'ab'], ['Part two', true, 'cd']]);
    expect(flattenSlots(doc).map((s) => s.page)).toEqual([1, 1, 2, 2]);
    // c (the first of Part two) moves to the top: Part two still starts at position 3
    doc = withSlotList(doc, moveSlot(slotList(doc), 2, 0));
    expect(doc.sections.map((s) => s.pages.flatMap((p) => p.slots.map((x) => x.id)).join(''))).toEqual(['ca', 'bd']);
    // removing the first question of a section hands the heading to the next one
    doc = withSlotList(doc, removeSlot(slotList(doc), 2));
    expect(doc.sections.map((s) => [s.heading, s.pages.flatMap((p) => p.slots.map((x) => x.id)).join('')])).toEqual([['', 'ca'], ['Part two', 'd']]);
    expect(parseQuiz(doc)).toEqual(doc);
  });
});

describe('presets', () => {
  it('applies a preset as a whole and recognises it again', async () => {
    const { applyPreset, matchPreset } = await import('./index');
    const base = newQuiz().settings;
    expect(matchPreset(base)).toBe(null);
    const exam = applyPreset({ ...base, timeLimitSeconds: 1800 }, 'exam');
    expect(exam).toMatchObject({ attempts: 1, behaviour: 'deferredfeedback', timeLimitSeconds: 1800 });
    expect(exam.review.rightAnswer).toEqual({ during: false, immediately: false, later: false, afterClose: true });
    expect(matchPreset(exam)).toBe('exam');
    expect(matchPreset({ ...exam, attempts: 2 })).toBe(null);
    expect(matchPreset(applyPreset(base, 'practice'))).toBe('practice');
    expect(matchPreset(applyPreset(base, 'selftest'))).toBe('selftest');
  });
});

describe('grading like Moodle (the full comparison runs against real Moodles in pnpm moodle:test)', () => {
  it('follows Moodle on wildcards, numbers, units, penalties and no answer', async () => {
    const { gradeResponse, gradeTries, matchesWildcard } = await import('./index');
    expect(matchesWildcard('  Mitochondria ', 'mito*', true)).toBe(true);
    expect(matchesWildcard('a*b', 'a\\*b', false)).toBe(true); // \* is a literal star
    expect(matchesWildcard('axb', 'a\\*b', false)).toBe(false);
    const num = QuestionContent.parse({ qtype: 'numerical', name: 'g', text: '<p>g?</p>', penalty: 0.3333333, hints: ['<p>h</p>'],
      answers: [{ id: 'a', value: '9.81', tolerance: 0.05, fraction: 1 }], unitMode: 'required', unitPenalty: 0.2,
      units: [{ id: 'u', name: 'm/s²', multiplier: 1 }, { id: 'v', name: 'cm/s²', multiplier: 100 }] });
    const n = (text: string) => gradeResponse(num, { qtype: 'numerical', text }).fraction;
    expect(n('981 cm/s²')).toBeCloseTo(1);
    expect(n('9.81')).toBeCloseTo(0.8);
    expect(n('9,81 m/s²')).toBe(0); // English Moodle: the comma is a thousands separator
    expect(n('')).toBe(null); // not answered
    // interactive: a wrong try then the right one costs one penalty; finishing early costs a penalty per try made
    const tries = (...t: string[]) => gradeTries(num, t.map((text) => ({ qtype: 'numerical' as const, text })), 'interactive').fraction!;
    expect(tries('12 m/s²', '9.81 m/s²')).toBeCloseTo(0.6666667, 6);
    expect(tries('9.81')).toBeCloseTo(0.8 - 0.3333333, 6);
  });
});

describe('equations and code (pass 11)', () => {
  it('keeps code as <code> and <pre>, and reads it back the same', async () => {
    const { textToHtml, htmlToText } = await import('./index');
    const text = 'Run `ls -a` first.\n\n```\nfor i in 1 2:\n\n  print(i < 3)\n```\n\nThen \\( x^2 \\) & more.';
    const html = textToHtml(text);
    expect(html).toBe('<p>Run <code>ls -a</code> first.</p><pre><code>for i in 1 2:\n\n  print(i &lt; 3)</code></pre><p>Then \\( x^2 \\) &amp; more.</p>');
    expect(htmlToText(html)).toBe(text);
    expect(textToHtml(htmlToText(html))).toBe(html);
    // what came before still reads the same
    expect(textToHtml('One\ntwo\n\nThree')).toBe('<p>One<br>two</p><p>Three</p>');
  });

  it('draws the common LaTeX as MathML for the preview', async () => {
    const { latexToMathml, typesetMath } = await import('./index');
    expect(latexToMathml('\\frac{a}{b}')).toBe('<math><mrow><mfrac><mrow><mi>a</mi></mrow><mrow><mi>b</mi></mrow></mfrac></mrow></math>');
    expect(latexToMathml('x^2 + y_1')).toBe('<math><mrow><msup><mi>x</mi><mn>2</mn></msup><mo>+</mo><msub><mi>y</mi><mn>1</mn></msub></mrow></math>');
    expect(latexToMathml('\\sqrt[3]{8} = 2')).toContain('<mroot><mrow><mn>8</mn></mrow><mrow><mn>3</mn></mrow></mroot>');
    expect(latexToMathml('\\sum_{i=1}^{n} i', true)).toContain('<munderover><mo largeop="true">∑</mo>');
    expect(latexToMathml('\\alpha \\le \\pi')).toBe('<math><mrow><mi>α</mi><mo>≤</mo><mi>π</mi></mrow></math>');
    expect(latexToMathml('\\foo')).toContain('<merror>');
    expect(typesetMath('<p>So \\( a &lt; b \\) and <code>\\(x\\)</code></p>')).toBe('<p>So <math><mrow><mi>a</mi><mo>&lt;</mo><mi>b</mi></mrow></math> and <code>\\(x\\)</code></p>');
    expect(typesetMath('<p>\\[ \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix} \\]</p>')).toContain('<mtable><mtr><mtd><mn>1</mn></mtd><mtd><mn>2</mn></mtd></mtr><mtr><mtd><mn>3</mn></mtd><mtd><mn>4</mn></mtd></mtr></mtable>');
  });
});
