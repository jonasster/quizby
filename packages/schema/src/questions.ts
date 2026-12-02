import { z } from 'zod';
import { isMoodleFraction } from './grades';
import { calculatedProblems } from './variants';

/**
 * Question content, one version of a question. Follows Moodle's question types and field meanings,
 * so export never has to guess. Text fields are HTML. Files (images) are media ids, referenced from
 * HTML as `@@PLUGINFILE@@/<filename>`, the way Moodle does.
 */

const Html = z.string();
const Fraction = z.number().min(-1).max(1).refine(isMoodleFraction, { message: 'Moodle does not accept this weight' });

export const FileRef = z.object({ mediaId: z.string(), filename: z.string().min(1) });
export type FileRef = z.infer<typeof FileRef>;

/** Fields every question type has. */
const Common = {
  /** Shown to authors only, like Moodle's "Question name". */
  name: z.string().min(1).max(255),
  text: Html,
  textFiles: z.array(FileRef).default([]),
  generalFeedback: Html.default(''),
  defaultMark: z.number().min(0).default(1),
  /** Hints for "Interactive with multiple tries". */
  hints: z.array(Html).default([]),
};

/** Feedback for right, partly right and wrong answers (Moodle's "combined feedback"). */
const Combined = {
  correctFeedback: Html.default(''),
  partialFeedback: Html.default(''),
  incorrectFeedback: Html.default(''),
};

const Penalty = z.number().min(0).max(1).default(0.3333333);

export const MultiChoice = z.object({
  qtype: z.literal('multichoice'),
  ...Common,
  ...Combined,
  penalty: Penalty,
  single: z.boolean().default(true),
  shuffle: z.boolean().default(true),
  numbering: z.enum(['abc', 'ABCD', '123', 'iii', 'IIII', 'none']).default('abc'),
  choices: z.array(z.object({ id: z.string(), text: Html, fraction: Fraction, feedback: Html.default('') })).min(2),
});

export const TrueFalse = z.object({
  qtype: z.literal('truefalse'),
  ...Common,
  correct: z.boolean(),
  feedbackTrue: Html.default(''),
  feedbackFalse: Html.default(''),
});

export const DragDropImage = z.object({
  qtype: z.literal('ddimageortext'),
  ...Common,
  ...Combined,
  penalty: Penalty,
  shuffle: z.boolean().default(true),
  /** null until the teacher adds a picture (a problem, not a schema error, so a new question can be saved) */
  background: FileRef.nullable().default(null),
  drags: z.array(z.object({ id: z.string(), label: z.string(), group: z.number().int().min(1).max(8).default(1), infinite: z.boolean().default(false) })).default([]),
  /** Zone positions (top left) in pixels of the background image, as Moodle stores them. */
  drops: z.array(z.object({ id: z.string(), x: z.number().min(0), y: z.number().min(0), dragId: z.string(), label: z.string().default('') })).default([]),
});

/** A point on the background image, in whole pixels as Moodle wants them. */
const Px = z.number().int().min(0);
/** Where a marker counts as right: a circle (centre and radius), a rectangle (top left and size) or a polygon. */
export const MarkerZone = z.discriminatedUnion('shape', [
  z.object({ id: z.string(), markerId: z.string(), shape: z.literal('circle'), x: Px, y: Px, r: Px.min(1) }),
  z.object({ id: z.string(), markerId: z.string(), shape: z.literal('rectangle'), x: Px, y: Px, w: Px.min(1), h: Px.min(1) }),
  z.object({ id: z.string(), markerId: z.string(), shape: z.literal('polygon'), points: z.array(z.tuple([Px, Px])).min(3) }),
]);
export type MarkerZone = z.infer<typeof MarkerZone>;

/** Drag and drop markers: students put labelled markers on a picture; each zone wants one of its marker. */
export const DragDropMarker = z.object({
  qtype: z.literal('ddmarker'),
  ...Common,
  ...Combined,
  penalty: Penalty,
  shuffle: z.boolean().default(false),
  /** the review highlights zones that didn't get their marker (Moodle's "Highlight dropzones with incorrect markers placed") */
  showMisplaced: z.boolean().default(false),
  background: FileRef.nullable().default(null),
  /** count: how many of this marker students get (ignored when infinite) */
  markers: z.array(z.object({ id: z.string(), label: z.string(), infinite: z.boolean().default(false), count: z.number().int().min(1).max(20).default(1) })).default([]),
  zones: z.array(MarkerZone).default([]),
});

/** Answers a student types: matched as text, * is a wildcard. Moodle wants one answer worth 100 %. */
const PositiveFraction = Fraction.refine((f) => f >= 0, { message: 'These weights cannot be negative' });

export const ShortAnswer = z.object({
  qtype: z.literal('shortanswer'),
  ...Common,
  penalty: Penalty,
  caseSensitive: z.boolean().default(false),
  answers: z.array(z.object({ id: z.string(), text: z.string(), fraction: PositiveFraction, feedback: Html.default('') })).min(1),
});

/**
 * A number, with an error margin per answer. Units: none (only the number is marked), optional (a unit
 * may be given and is converted), or required (a missing or wrong unit costs `unitPenalty` of the mark).
 * The first unit is the one the answers are in; the others convert to it by their multiplier.
 */
/** Units for numbers: Moodle's numerical options, shared by numerical and the calculated types. */
const Units = {
  unitMode: z.enum(['none', 'optional', 'required']).default('none'),
  units: z.array(z.object({ id: z.string(), name: z.string(), multiplier: z.number().positive() })).default([]),
  unitPenalty: z.number().min(0).max(1).default(0.1),
  unitDisplay: z.enum(['input', 'radio', 'select']).default('input'),
  unitsLeft: z.boolean().default(false),
};

export const Numerical = z.object({
  qtype: z.literal('numerical'),
  ...Common,
  penalty: Penalty,
  answers: z.array(z.object({
    id: z.string(),
    /** a number, or * for "any other answer" */
    value: z.string(),
    tolerance: z.number().min(0).default(0),
    fraction: PositiveFraction,
    feedback: Html.default(''),
  })).min(1),
  ...Units,
});

/** A wildcard {name} in a calculated question: its values, one per variant, and how new ones are drawn. */
export const Wildcard = z.object({
  id: z.string(),
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9\-_\s]*$/),
  min: z.number().default(1),
  max: z.number().default(10),
  decimals: z.number().int().min(0).max(10).default(1),
  distribution: z.enum(['uniform', 'loguniform']).default('uniform'),
  /** as Moodle keeps them, so 4.0 is shown as 4.0 */
  values: z.array(z.string()).max(100).default([]),
});
export type Wildcard = z.infer<typeof Wildcard>;

/** How a calculated answer is marked and shown: its margin, and its decimals or significant figures. */
const CalcAnswer = {
  tolerance: z.number().min(0).default(0.01),
  /** relative: a share of the answer; nominal: plus or minus; geometric: times or divided by 1 + tolerance */
  toleranceType: z.enum(['relative', 'nominal', 'geometric']).default('relative'),
  format: z.enum(['decimals', 'significant']).default('decimals'),
  length: z.number().int().min(0).max(9).default(2),
};

/**
 * Calculated: the answers are formulas in wildcards like {a}; each student gets one set of the wildcards' values
 * (a variant). Simple calculated is the same with Moodle's simpler editing form. Units work as in numerical.
 */
const calculatedOf = <T extends 'calculated' | 'calculatedsimple'>(qtype: T) => z.object({
  qtype: z.literal(qtype),
  ...Common,
  penalty: Penalty,
  answers: z.array(z.object({
    id: z.string(),
    /** a formula such as 2*({a}+{b}), or * for "any other answer" */
    formula: z.string(),
    fraction: PositiveFraction,
    feedback: Html.default(''),
    ...CalcAnswer,
  })).min(1),
  ...Units,
  wildcards: z.array(Wildcard).default([]),
});
export const Calculated = calculatedOf('calculated');
export const CalculatedSimple = calculatedOf('calculatedsimple');

/** Calculated multiple choice: choices written with {=formulas}, worked out for each student's variant. */
export const CalculatedMulti = z.object({
  qtype: z.literal('calculatedmulti'),
  ...Common,
  ...Combined,
  penalty: Penalty,
  single: z.boolean().default(true),
  shuffle: z.boolean().default(true),
  numbering: z.enum(['abc', 'ABCD', '123', 'iii', 'IIII', 'none']).default('abc'),
  /** text is plain text with {=formula} and {wildcard}; format and length say how formulas are printed */
  choices: z.array(z.object({ id: z.string(), text: z.string(), fraction: Fraction, feedback: Html.default(''), format: CalcAnswer.format, length: CalcAnswer.length })).min(2),
  wildcards: z.array(Wildcard).default([]),
});

/**
 * Pairs to match. A pair with no left-hand text is an extra wrong answer on the right, as in Moodle.
 * Moodle wants at least two pairs and three answers in all.
 */
export const Matching = z.object({
  qtype: z.literal('match'),
  ...Common,
  ...Combined,
  penalty: Penalty,
  shuffle: z.boolean().default(true),
  showNumCorrect: z.boolean().default(true),
  /** extra: a wrong answer with nothing on the left, offered in every list */
  pairs: z.array(z.object({ id: z.string(), text: Html, answer: z.string(), extra: z.boolean().default(false) })).min(1),
});

/** Marked by the teacher. Moodle's response options, one to one. */
export const Essay = z.object({
  qtype: z.literal('essay'),
  ...Common,
  responseFormat: z.enum(['editor', 'editorfilepicker', 'plain', 'monospaced', 'noinline']).default('editor'),
  responseRequired: z.boolean().default(true),
  lines: z.number().int().min(5).max(40).default(10),
  minWords: z.number().int().min(0).nullable().default(null),
  maxWords: z.number().int().min(0).nullable().default(null),
  /** files a student may attach: 0 to 3, or -1 for unlimited */
  attachments: z.number().int().min(-1).max(3).default(0),
  attachmentsRequired: z.number().int().min(0).max(3).default(0),
  graderInfo: Html.default(''),
  template: Html.default(''),
});

/**
 * Random short-answer matching: Moodle picks `choose` short-answer questions from this question's own category
 * (and its subcategories, if asked) and makes a matching question of them. So those short-answer questions go
 * to Moodle with it, and there must be at least `choose` of them.
 */
export const RandomShortAnswerMatching = z.object({
  qtype: z.literal('randomsamatch'),
  ...Common,
  ...Combined,
  penalty: Penalty,
  choose: z.number().int().min(2).max(20).default(3),
  includeSubcategories: z.boolean().default(false),
  showNumCorrect: z.boolean().default(true),
});

/**
 * Select missing words (gapselect) and drag and drop into text (ddwtos). The text marks each gap as Moodle does,
 * [[n]], where n is the right choice's place in `choices` (1-based). A gap offers the choices of the right choice's
 * group; choices no gap points at are the extra wrong ones.
 */
const GapChoice = z.object({ id: z.string(), text: z.string(), group: z.number().int().min(1).max(20).default(1) });
export const GapSelect = z.object({
  qtype: z.literal('gapselect'),
  ...Common,
  ...Combined,
  penalty: Penalty,
  shuffle: z.boolean().default(true),
  showNumCorrect: z.boolean().default(true),
  choices: z.array(GapChoice).min(1),
});
export const DragDropText = z.object({
  qtype: z.literal('ddwtos'),
  ...Common,
  ...Combined,
  penalty: Penalty,
  shuffle: z.boolean().default(true),
  showNumCorrect: z.boolean().default(true),
  /** infinite: the word can be dropped in more than one gap */
  choices: z.array(GapChoice.extend({ infinite: z.boolean().default(false) })).min(1),
});

/** Moodle's ordering grading methods, by their names in Moodle XML. */
export const ORDERING_GRADING = [
  'ALL_OR_NOTHING', 'ABSOLUTE_POSITION', 'RELATIVE_NEXT_EXCLUDE_LAST', 'RELATIVE_NEXT_INCLUDE_LAST',
  'RELATIVE_ONE_PREVIOUS_AND_NEXT', 'RELATIVE_ALL_PREVIOUS_AND_NEXT', 'LONGEST_ORDERED_SUBSET', 'LONGEST_CONTIGUOUS_SUBSET', 'RELATIVE_TO_CORRECT',
] as const;

/** Put items in order. `items` is the right order; students get them shuffled. */
export const Ordering = z.object({
  qtype: z.literal('ordering'),
  ...Common,
  ...Combined,
  penalty: Penalty,
  items: z.array(z.object({ id: z.string(), text: Html })).min(2),
  layout: z.enum(['vertical', 'horizontal']).default('vertical'),
  /** all items, or a random or contiguous selection of selectCount of them */
  select: z.enum(['all', 'random', 'contiguous']).default('all'),
  selectCount: z.number().int().min(2).default(2),
  grading: z.enum(ORDERING_GRADING).default('ABSOLUTE_POSITION'),
  showGrading: z.boolean().default(true),
  numbering: z.enum(['none', 'abc', 'ABCD', '123', 'iii', 'IIII']).default('none'),
  showNumCorrect: z.boolean().default(false),
});

/**
 * Embedded answers (Cloze). The text marks each part as Moodle's backup does, {#n} for the n-th part; Quizby writes
 * Moodle's {weight:TYPE:answers} codes on export, so teachers never type them.
 */
export const ClozePart = z.object({
  id: z.string(),
  kind: z.enum(['shortanswer', 'numerical', 'multichoice', 'multiresponse']),
  /** the part's share of the question's mark (Moodle's {n:…}) */
  weight: z.number().int().min(1).max(100).default(1),
  caseSensitive: z.boolean().default(false),
  /** multiple choice: a drop-down menu, or buttons in a column or a row */
  display: z.enum(['dropdown', 'vertical', 'horizontal']).default('dropdown'),
  shuffle: z.boolean().default(false),
  answers: z.array(z.object({
    id: z.string(), text: z.string(), fraction: z.number().min(-1).max(1), feedback: z.string().default(''),
    /** numerical parts: error margin */
    tolerance: z.number().min(0).default(0),
  })).min(1),
});
export type ClozePart = z.infer<typeof ClozePart>;
export const Cloze = z.object({
  qtype: z.literal('multianswer'),
  ...Common,
  penalty: Penalty,
  parts: z.array(ClozePart).min(1),
});

/** Information between questions: no answer, no mark. */
export const Description = z.object({
  qtype: z.literal('description'),
  ...Common,
  defaultMark: z.number().min(0).max(0).default(0),
});

/** The types built so far. Later passes add the rest of Moodle's 17 core types. */
export const QuestionContent = z.discriminatedUnion('qtype', [MultiChoice, TrueFalse, ShortAnswer, Numerical, Matching, RandomShortAnswerMatching, GapSelect, DragDropText, Ordering, Cloze, Essay, Description, DragDropImage, DragDropMarker, Calculated, CalculatedSimple, CalculatedMulti]);
export type QuestionContent = z.infer<typeof QuestionContent>;
export type QuestionType = QuestionContent['qtype'];

/** Types that take no answer and no mark, which Moodle does not number. */
export const isInfoOnly = (q: { qtype: string }) => q.qtype === 'description';

/**
 * Problems a teacher should fix before export, beyond what the schema already refuses. Codes, so the
 * editor can say them in the teacher's language; PROBLEM_TEXT has the English wording.
 */
export type QuestionProblem = 'noText' | 'noRightAnswer' | 'notFull' | 'notHundred' | 'emptyChoice' | 'badDropZone'
  | 'badNumber' | 'tooFewPairs' | 'emptyPair' | 'wordLimits' | 'unitName'
  /** quiz-level: a random slot has too few questions to draw from; a fixed question is a draft */
  | 'tooFewRandom' | 'draft'
  /** random short-answer matching: fewer short-answer questions in its category than it picks */
  | 'tooFewShortAnswers'
  /** gaps and Cloze: no gap in the text, a gap that points at no choice or part, a part nothing points at, a part with no right answer */
  | 'noGaps' | 'badGap' | 'unusedPart' | 'partNoRight'
  /** image questions: no picture, no zones, fewer markers than the zones that want them */
  | 'noBackground' | 'noZones' | 'tooFewMarkers'
  /** calculated: no wildcards, a {name} with no wildcard, too few values, a formula Moodle refuses or can't work out */
  | 'noWildcards' | 'unknownWildcard' | 'noValues' | 'badFormula' | 'formulaFails' | 'badLength';

export const PROBLEM_TEXT: Record<QuestionProblem, string> = {
  noText: 'The question has no text.',
  noRightAnswer: 'No answer is marked as right.',
  notFull: 'One answer must be worth 100 %.',
  notHundred: 'The right answers must add up to 100 %.',
  emptyChoice: 'An answer is empty.',
  badDropZone: 'A drop zone points at a label that does not exist.',
  badNumber: 'An answer is not a number.',
  tooFewPairs: 'Matching needs at least two pairs and three answers.',
  emptyPair: 'A pair has text on the left but no answer.',
  wordLimits: 'The minimum word count is above the maximum.',
  unitName: 'A unit has no name, or two units have the same name.',
  tooFewRandom: 'Too few questions to draw from.',
  draft: 'This question is a draft, so it can’t be exported.',
  tooFewShortAnswers: 'There are fewer short-answer questions in this category than it picks.',
  noGaps: 'The text has no gaps.',
  badGap: 'A gap in the text points at an answer that does not exist.',
  unusedPart: 'A part is not in the text.',
  partNoRight: 'A part has no right answer.',
  noBackground: 'The question has no picture.',
  noZones: 'The picture has no drop zones.',
  tooFewMarkers: 'A marker is wanted by more zones than students get of it.',
  noWildcards: 'The answers use no wildcards like {a}.',
  unknownWildcard: 'A formula uses a wildcard that isn’t defined.',
  noValues: 'A wildcard has no values yet.',
  badFormula: 'A formula has a mistake Moodle won’t accept.',
  formulaFails: 'A formula can’t be worked out for some values (for example a division by zero).',
  badLength: 'An answer is shown with 0 significant figures.',
};

const blank = (html: string) => !html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
/** A number as Moodle reads one: digits with a point or comma, an optional exponent; or * for any other answer. */
export const isNumberAnswer = (v: string) => v.trim() === '*' || /^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/.test(v.trim());

export function questionProblems(q: QuestionContent): QuestionProblem[] {
  const problems: QuestionProblem[] = [];
  if (blank(q.text) && !q.textFiles.length) problems.push('noText');
  const best = (fs: number[]) => {
    const b = Math.max(...fs);
    if (b <= 0) problems.push('noRightAnswer');
    else if (b < 1) problems.push('notFull');
  };
  if (q.qtype === 'multichoice') {
    const top = Math.max(...q.choices.map((c) => c.fraction));
    if (top <= 0) problems.push('noRightAnswer');
    else if (!q.single) {
      const total = q.choices.filter((c) => c.fraction > 0).reduce((s, c) => s + c.fraction, 0);
      if (Math.abs(total - 1) > 0.0001) problems.push('notHundred');
    } else if (top < 1) {
      problems.push('notFull');
    }
    if (q.choices.some((c) => blank(c.text))) problems.push('emptyChoice');
  }
  if (q.qtype === 'shortanswer') {
    best(q.answers.map((a) => a.fraction));
    if (q.answers.some((a) => !a.text.trim())) problems.push('emptyChoice');
  }
  if (q.qtype === 'numerical') {
    best(q.answers.map((a) => a.fraction));
    if (q.answers.some((a) => !isNumberAnswer(a.value))) problems.push('badNumber');
    if (q.unitMode !== 'none') {
      const names = q.units.map((u) => u.name.trim());
      if (!names.length || names.some((n) => !n) || new Set(names).size !== names.length) problems.push('unitName');
    }
  }
  if (q.qtype === 'match') {
    const withText = q.pairs.filter((p) => !p.extra && !blank(p.text));
    if (withText.length < 2 || q.pairs.filter((p) => p.answer.trim()).length < 3) problems.push('tooFewPairs');
    if (withText.some((p) => !p.answer.trim())) problems.push('emptyPair');
  }
  if (q.qtype === 'gapselect' || q.qtype === 'ddwtos') {
    const gaps = [...q.text.matchAll(/\[\[(\d+)\]\]/g)].map((m) => Number(m[1]));
    if (!gaps.length) problems.push('noGaps');
    if (gaps.some((n) => n < 1 || n > q.choices.length)) problems.push('badGap');
    if (q.choices.some((c) => !c.text.trim())) problems.push('emptyChoice');
  }
  if (q.qtype === 'ordering' && q.items.some((i) => blank(i.text))) problems.push('emptyChoice');
  if (q.qtype === 'multianswer') {
    const used = [...q.text.matchAll(/\{#(\d+)\}/g)].map((m) => Number(m[1]));
    if (!used.length) problems.push('noGaps');
    if (used.some((n) => n < 1 || n > q.parts.length)) problems.push('badGap');
    if (q.parts.some((_, i) => !used.includes(i + 1))) problems.push('unusedPart');
    if (q.parts.some((p) => (p.kind === 'multiresponse' ? !p.answers.some((a) => a.fraction > 0) : !p.answers.some((a) => a.fraction >= 0.999999)))) problems.push('partNoRight');
    if (q.parts.some((p) => p.answers.some((a) => !a.text.trim()))) problems.push('emptyChoice');
  }
  if (q.qtype === 'essay' && q.minWords && q.maxWords && q.minWords > q.maxWords) problems.push('wordLimits');
  if (q.qtype === 'ddimageortext') {
    const drags = new Set(q.drags.map((d) => d.id));
    if (!q.background) problems.push('noBackground');
    if (!q.drops.length) problems.push('noZones');
    if (q.drops.some((d) => !drags.has(d.dragId))) problems.push('badDropZone');
    if (q.drags.some((d) => !d.label.trim())) problems.push('emptyChoice');
  }
  if (q.qtype === 'ddmarker') {
    const markers = new Map(q.markers.map((m) => [m.id, m]));
    if (!q.background) problems.push('noBackground');
    if (!q.zones.length) problems.push('noZones');
    if (q.zones.some((z) => !markers.has(z.markerId))) problems.push('badDropZone');
    if (q.markers.some((m) => !m.label.trim())) problems.push('emptyChoice');
    if (q.markers.some((m) => !m.infinite && q.zones.filter((z) => z.markerId === m.id).length > m.count)) problems.push('tooFewMarkers');
  }
  if (q.qtype === 'calculated' || q.qtype === 'calculatedsimple' || q.qtype === 'calculatedmulti') problems.push(...calculatedProblems(q));
  return problems;
}
