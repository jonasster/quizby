// Prescribed answers for the questions in the app-made fixture quiz (apps/server/src/fixture.ts). Moodle grades them
// (tools/moodle/grade_cases.php) and so does Quizby's preview (packages/schema/src/grading.ts); the marks must match.
// Answers name things by their text, so the same case means the same thing on both sides.

import { clozePartQuestion, filledQuestion, type Behaviour, type QuestionContent, type Response } from '../packages/schema/src/index.ts';

export type Answer =
  | { choose: string[] }
  | { value: boolean | null }
  | { text: string; unit?: string }
  | { pairs: Record<string, string> }
  /** gaps: the word in each gap, in text order */
  | { gaps: string[] }
  /** ordering: the items' texts in the student's order */
  | { order: string[] }
  /** Cloze: one answer per part, in order (null for a part left blank) */
  | { parts: (Answer | null)[] }
  /** drag onto an image: the label on each drop zone, in order ('' for none) */
  | { drops: string[] }
  /** markers: for each marker's label, where its copies are, in pixels of the picture */
  | { markers: Record<string, [number, number][]> };

/** variant: for the calculated types, which set of the wildcards' values the student gets (from 1) */
export interface Case { id: string; question: string; behaviour: Behaviour; tries: Answer[]; variant?: number }

const all: Behaviour[] = ['deferredfeedback', 'immediatefeedback', 'interactive'];
/** One-try cases run under each behaviour (with one try they must agree); multi-try ones are interactive. */
const each = (id: string, question: string, answer: Answer, variant?: number): Case[] => all.map((b) => ({ id: `${id}-${b.slice(0, 5)}`, question, behaviour: b, tries: [answer], variant }));
const tries = (id: string, question: string, list: Answer[], variant?: number): Case => ({ id, question, behaviour: 'interactive', tries: list, variant });

export const CASES: Case[] = [
  // multiple choice, one right answer (Chloroplast 100 %); one hint, so two tries
  ...each('mc-right', 'Organelle', { choose: ['Chloroplast'] }),
  ...each('mc-wrong', 'Organelle', { choose: ['Nucleus'] }),
  ...each('mc-none', 'Organelle', { choose: [] }),
  tries('mc-second-try', 'Organelle', [{ choose: ['Nucleus'] }, { choose: ['Chloroplast'] }]),
  tries('mc-never', 'Organelle', [{ choose: ['Nucleus'] }, { choose: ['Mitochondrion'] }]),
  // several right answers (three at 1/3, "A skeleton" −50 %); two hints
  ...each('multi-two', 'Plant cell parts', { choose: ['Cell wall', 'Chloroplasts'] }),
  ...each('multi-all-right', 'Plant cell parts', { choose: ['Cell wall', 'Chloroplasts', 'Cell membrane'] }),
  ...each('multi-everything', 'Plant cell parts', { choose: ['Cell wall', 'Chloroplasts', 'Cell membrane', 'A skeleton'] }),
  ...each('multi-negative', 'Plant cell parts', { choose: ['Cell wall', 'A skeleton'] }),
  tries('multi-third-try', 'Plant cell parts', [{ choose: ['Cell wall'] }, { choose: ['Cell wall', 'A skeleton'] }, { choose: ['Cell wall', 'Chloroplasts', 'Cell membrane'] }]),
  // true or false (false is right)
  ...each('tf-right', 'Animal cell wall', { value: false }),
  ...each('tf-wrong', 'Animal cell wall', { value: true }),
  // short answer (mitochondrion, mitochondria; * gets 0 with feedback); two hints
  ...each('sa-case', 'Powerhouse', { text: 'Mitochondria' }),
  ...each('sa-spaces', 'Powerhouse', { text: '  mitochondrion ' }),
  ...each('sa-wrong', 'Powerhouse', { text: 'nucleus' }),
  ...each('sa-empty', 'Powerhouse', { text: '' }),
  tries('sa-third-try', 'Powerhouse', [{ text: 'nucleus' }, { text: 'golgi' }, { text: 'mitochondria' }]),
  // numerical: 9.81 ± 0.05 (100 %), 10 (50 %); m/s² ×1, cm/s² ×100; unit required, 20 % off without it; two hints
  ...each('num-right', 'Gravity', { text: '9.81 m/s²' }),
  ...each('num-other-unit', 'Gravity', { text: '981 cm/s²' }),
  ...each('num-no-unit', 'Gravity', { text: '9.8' }),
  ...each('num-half', 'Gravity', { text: '10 m/s²' }),
  ...each('num-exponent', 'Gravity', { text: '1e1 m/s²' }),
  ...each('num-in-tolerance', 'Gravity', { text: '9.83m/s²' }),
  ...each('num-comma', 'Gravity', { text: '9,81 m/s²' }), // an English Moodle reads the comma as a thousands separator
  ...each('num-unknown-unit', 'Gravity', { text: '9.81 km' }),
  ...each('num-not-a-number', 'Gravity', { text: 'about ten' }),
  tries('num-second-try', 'Gravity', [{ text: '12 m/s²' }, { text: '9.81 m/s²' }]),
  // matching (three items, one extra wrong answer); two hints; countback part by part in interactive
  ...each('match-right', 'Organelle jobs', { pairs: { Nucleus: 'Holds the DNA', Ribosome: 'Makes proteins', Chloroplast: 'Photosynthesis' } }),
  ...each('match-two', 'Organelle jobs', { pairs: { Nucleus: 'Holds the DNA', Ribosome: 'Makes proteins', Chloroplast: 'Digests food' } }),
  ...each('match-none', 'Organelle jobs', { pairs: {} }),
  tries('match-countback', 'Organelle jobs', [
    { pairs: { Nucleus: 'Holds the DNA', Ribosome: 'Digests food', Chloroplast: 'Makes proteins' } },
    { pairs: { Nucleus: 'Holds the DNA', Ribosome: 'Makes proteins', Chloroplast: 'Digests food' } },
    { pairs: { Nucleus: 'Holds the DNA', Ribosome: 'Makes proteins', Chloroplast: 'Photosynthesis' } },
  ]),
  tries('match-changed-mind', 'Organelle jobs', [
    { pairs: { Nucleus: 'Holds the DNA', Ribosome: 'Makes proteins', Chloroplast: 'Digests food' } },
    { pairs: { Nucleus: 'Makes proteins', Ribosome: 'Makes proteins', Chloroplast: 'Photosynthesis' } },
    { pairs: { Nucleus: 'Holds the DNA', Ribosome: 'Makes proteins', Chloroplast: 'Photosynthesis' } },
  ]),
  // select missing words: [[1]] nucleus, [[2]] ribosome; vacuole is extra; two hints; countback per gap
  ...each('gap-right', 'Select words', { gaps: ['nucleus', 'ribosome'] }),
  ...each('gap-swapped', 'Select words', { gaps: ['ribosome', 'nucleus'] }),
  ...each('gap-half', 'Select words', { gaps: ['nucleus', ''] }),
  ...each('gap-none', 'Select words', { gaps: [] }),
  tries('gap-countback', 'Select words', [{ gaps: ['vacuole', 'ribosome'] }, { gaps: ['nucleus', 'vacuole'] }, { gaps: ['nucleus', 'ribosome'] }]),
  // drag and drop into text: two groups; respiration can be used twice
  ...each('drag-right', 'Drag words', { gaps: ['photosynthesis', 'chloroplasts'] }),
  ...each('drag-wrong', 'Drag words', { gaps: ['respiration', 'roots'] }),
  ...each('drag-half', 'Drag words', { gaps: ['photosynthesis', 'roots'] }),
  tries('drag-second-try', 'Drag words', [{ gaps: ['respiration', 'chloroplasts'] }, { gaps: ['photosynthesis', 'chloroplasts'] }]),
  // ordering by absolute position
  ...each('order-right', 'Order mitosis', { order: ['Prophase', 'Metaphase', 'Anaphase', 'Telophase'] }),
  ...each('order-swapped', 'Order mitosis', { order: ['Metaphase', 'Prophase', 'Anaphase', 'Telophase'] }),
  ...each('order-reversed', 'Order mitosis', { order: ['Telophase', 'Anaphase', 'Metaphase', 'Prophase'] }),
  tries('order-second-try', 'Order mitosis', [{ order: ['Metaphase', 'Prophase', 'Anaphase', 'Telophase'] }, { order: ['Prophase', 'Metaphase', 'Anaphase', 'Telophase'] }]),
  // ordering by the longest run in the right order
  ...each('subset-three', 'Order by subset', { order: ['Prophase', 'Anaphase', 'Metaphase', 'Telophase'] }),
  ...each('subset-front', 'Order by subset', { order: ['Metaphase', 'Prophase', 'Anaphase', 'Telophase'] }),
  ...each('subset-reversed', 'Order by subset', { order: ['Telophase', 'Anaphase', 'Metaphase', 'Prophase'] }),
  // Cloze: short answer (1), drop-down (2), number (1), several answers (1)
  ...each('cloze-right', 'Cloze', { parts: [{ text: 'Copenhagen' }, { choose: ['nucleus'] }, { text: '9.81' }, { choose: ['Nucleus', 'Ribosome'] }] }),
  ...each('cloze-partial', 'Cloze', { parts: [{ text: 'Kobenhavn' }, { choose: ['ribosome'] }, { text: '10' }, { choose: ['Nucleus', 'Cytoplasm'] }] }),
  ...each('cloze-one-part', 'Cloze', { parts: [{ text: 'Copenhagen' }, null, null, null] }),
  ...each('cloze-none', 'Cloze', { parts: [null, null, null, null] }),
  tries('cloze-countback', 'Cloze', [
    { parts: [{ text: 'Copenhagen' }, { choose: ['ribosome'] }, { text: '1' }, null] },
    { parts: [{ text: 'Copenhagen' }, { choose: ['nucleus'] }, { text: '9.81' }, { choose: ['Nucleus', 'Ribosome'] }] },
  ]),
  // drag onto an image: three zones (Nucleus, Membrane, Membrane; Membrane can be used again, Wall is extra)
  ...each('ddi-right', 'Label image', { drops: ['Nucleus', 'Membrane', 'Membrane'] }),
  ...each('ddi-one-wrong', 'Label image', { drops: ['Nucleus', 'Wall', 'Membrane'] }),
  ...each('ddi-incomplete', 'Label image', { drops: ['Nucleus', '', ''] }),
  ...each('ddi-none', 'Label image', { drops: [] }),
  tries('ddi-countback', 'Label image', [{ drops: ['Wall', 'Membrane', 'Nucleus'] }, { drops: ['Nucleus', 'Membrane', 'Wall'] }, { drops: ['Nucleus', 'Membrane', 'Membrane'] }]),
  tries('ddi-incomplete-try', 'Label image', [{ drops: ['Nucleus', '', ''] }, { drops: ['Nucleus', 'Membrane', 'Membrane'] }]),
  // markers: a circle (Nucleus), a rectangle and a triangle (Wall, any number of copies); Spare is a decoy
  ...each('ddm-right', 'Mark image', { markers: { Nucleus: [[200, 130]], Wall: [[50, 10], [10, 250]] } }),
  ...each('ddm-edges', 'Mark image', { markers: { Nucleus: [[240, 130]], Wall: [[400, 20], [30, 230]] } }),
  ...each('ddm-just-outside', 'Mark image', { markers: { Nucleus: [[229, 160]], Wall: [[50, 21], [31, 229]] } }),
  ...each('ddm-extra-markers', 'Mark image', { markers: { Nucleus: [[200, 130]], Wall: [[50, 10], [10, 250], [300, 200]], Spare: [[100, 100], [120, 120]] } }),
  ...each('ddm-one-copy-two-zones', 'Mark image', { markers: { Wall: [[5, 15]] } }),
  ...each('ddm-two-in-one-zone', 'Mark image', { markers: { Wall: [[50, 10], [60, 10]] } }),
  ...each('ddm-wrong-marker', 'Mark image', { markers: { Spare: [[200, 130]] } }),
  ...each('ddm-none', 'Mark image', { markers: {} }),
  tries('ddm-countback', 'Mark image', [
    { markers: { Nucleus: [[200, 130]], Wall: [[300, 200]] } },
    { markers: { Nucleus: [[10, 10]], Wall: [[50, 10]] } },
    { markers: { Nucleus: [[200, 130]], Wall: [[50, 10], [10, 250]] } },
  ]),
  tries('ddm-too-many-then-right', 'Mark image', [
    { markers: { Nucleus: [[200, 130]], Wall: [[50, 10], [10, 250]], Spare: [[100, 100], [110, 100]] } },
    { markers: { Nucleus: [[200, 130]], Wall: [[50, 10], [10, 250]] } },
  ]),
  // calculated: perimeter 2(a+b) ± 1 % (variant 1: 11.4, variant 3: 25.6); a+b 50 % within ×/÷ 1.05; cm, mm ×10;
  // the unit is required, 20 % off without it
  ...each('calc-right', 'Perimeter', { text: '25.6 cm' }, 3),
  ...each('calc-variant-1', 'Perimeter', { text: '11.4 cm' }, 1),
  ...each('calc-other-variant', 'Perimeter', { text: '25.6 cm' }, 1),
  ...each('calc-mm', 'Perimeter', { text: '256 mm' }, 3),
  ...each('calc-no-unit', 'Perimeter', { text: '25.6' }, 3),
  ...each('calc-tolerance-edge', 'Perimeter', { text: '25.85 cm' }, 3),
  ...each('calc-just-outside', 'Perimeter', { text: '25.86 cm' }, 3),
  ...each('calc-half', 'Perimeter', { text: '12.8 cm' }, 3),
  ...each('calc-geometric-edge', 'Perimeter', { text: '13.44 cm' }, 3),
  ...each('calc-geometric-low', 'Perimeter', { text: '12.19 cm' }, 3),
  ...each('calc-geometric-out', 'Perimeter', { text: '13.45 cm' }, 3),
  ...each('calc-empty', 'Perimeter', { text: '' }, 2),
  tries('calc-second-try', 'Perimeter', [{ text: '12.8 cm' }, { text: '25.6 cm' }], 3),
  // simple calculated: d/t ± 2 (variant 2: 95/2.0 = 47.5; variant 3: 60)
  ...each('simple-right', 'Speed', { text: '47.5' }, 2),
  ...each('simple-edge', 'Speed', { text: '49.5' }, 2),
  ...each('simple-out', 'Speed', { text: '49.6' }, 2),
  ...each('simple-variant-3', 'Speed', { text: '60' }, 3),
  ...each('simple-comma', 'Speed', { text: '47,5' }, 2),
  tries('simple-third-try', 'Speed', [{ text: '40' }, { text: '45' }, { text: '48' }], 2),
  // calculated multiple choice: x² (variant 1: 9 of 9, 6, 7; variant 2: 16 of 16, 8, 9)
  ...each('cmulti-right', 'Square', { choose: ['16'] }, 2),
  ...each('cmulti-wrong', 'Square', { choose: ['8'] }, 2),
  ...each('cmulti-variant-1', 'Square', { choose: ['9'] }, 1),
  ...each('cmulti-none', 'Square', { choose: [] }, 1),
  tries('cmulti-second-try', 'Square', [{ choose: ['7'] }, { choose: ['9'] }], 1),
];

const plain = (h: string) => h.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim();

/** A case's answer in Quizby's terms, for this question's content. */
export function toResponse(q: QuestionContent, a: Answer, variant = 1): Response {
  if ((q.qtype === 'calculated' || q.qtype === 'calculatedsimple') && 'text' in a) return { qtype: 'calculated', variant, text: a.text, unit: a.unit };
  if (q.qtype === 'calculatedmulti' && 'choose' in a) {
    // choices by their text as worked out for the variant
    const filled = filledQuestion(q, variant).choices;
    return { qtype: 'calculatedmulti', variant, choices: filled.filter((c) => a.choose.includes(plain(c.text))).map((c) => c.id) };
  }
  if (q.qtype === 'multichoice' && 'choose' in a) return { qtype: 'multichoice', choices: q.choices.filter((c) => a.choose.includes(plain(c.text))).map((c) => c.id) };
  if (q.qtype === 'truefalse' && 'value' in a) return { qtype: 'truefalse', value: a.value };
  if (q.qtype === 'shortanswer' && 'text' in a) return { qtype: 'shortanswer', text: a.text };
  if (q.qtype === 'numerical' && 'text' in a) return { qtype: 'numerical', text: a.text, unit: a.unit };
  if (q.qtype === 'match' && 'pairs' in a) {
    return { qtype: 'match', pairs: Object.fromEntries(q.pairs.filter((p) => !p.extra).map((p) => [p.id, a.pairs[plain(p.text)] ?? ''])) };
  }
  if ((q.qtype === 'gapselect' || q.qtype === 'ddwtos') && 'gaps' in a) {
    // each gap offers the choices of its right answer's group
    const right = [...q.text.matchAll(/\[\[(\d+)\]\]/g)].map((m) => q.choices[Number(m[1]) - 1]);
    return { qtype: q.qtype, gaps: right.map((r, i) => q.choices.find((c) => c.group === r?.group && c.text === (a.gaps[i] ?? ''))?.id ?? '') };
  }
  if (q.qtype === 'ddimageortext' && 'drops' in a) {
    // each zone offers the labels of its right label's group
    return { qtype: 'ddimageortext', gaps: q.drops.map((d, i) => {
      const group = q.drags.find((g) => g.id === d.dragId)?.group;
      return q.drags.find((g) => g.group === group && g.label === (a.drops[i] ?? ''))?.id ?? '';
    }) };
  }
  if (q.qtype === 'ddmarker' && 'markers' in a) {
    return { qtype: 'ddmarker', markers: Object.fromEntries(q.markers.map((m) => [m.id, a.markers[m.label] ?? []])) };
  }
  if (q.qtype === 'ordering' && 'order' in a) return { qtype: 'ordering', order: a.order.map((t) => q.items.find((i) => plain(i.text) === t)!.id) };
  if (q.qtype === 'multianswer' && 'parts' in a) {
    return { qtype: 'multianswer', parts: q.parts.map((p, i) => {
      const part = a.parts[i];
      if (!part) return null;
      return toResponse(clozePartQuestion(p), part);
    }) };
  }
  throw new Error(`no answer form for ${q.qtype}`);
}
