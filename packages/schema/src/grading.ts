import { formatNumber } from './calculated';
import { inZone } from './images';
import { filledQuestion, withinWorked, workedAnswers } from './variants';
import type { ClozePart, QuestionContent } from './questions';

/**
 * Grading as Moodle grades, so the student preview gives the marks Moodle will. Each rule follows Moodle's code
 * (question/type/<type>/question.php and question/behaviour/*, © Moodle Pty Ltd and contributors, GPL v3 or later),
 * and an automated test submits the same answers to a real Moodle and compares (scripts/moodle-restore-test.ts).
 *
 * Part of Quizby. GPL v3 or later; see LICENSE.
 */

/** A student's answer to one question, in Quizby's terms (choice ids, not Moodle's shuffled positions). */
export type Response =
  | { qtype: 'multichoice'; choices: string[] }
  | { qtype: 'truefalse'; value: boolean | null }
  | { qtype: 'shortanswer'; text: string }
  | { qtype: 'numerical'; text: string; unit?: string }
  | { qtype: 'match'; pairs: Record<string, string> }
  | { qtype: 'essay'; text: string }
  /** the chosen choice id for each gap, in text order ('' for an empty gap); for drag onto an image, the label id per drop zone */
  | { qtype: 'gapselect' | 'ddwtos' | 'ddimageortext'; gaps: string[] }
  /** drag and drop markers: for each marker id, where its copies were put, in pixels of the picture */
  | { qtype: 'ddmarker'; markers: Record<string, [number, number][]> }
  /** item ids in the order the student put them */
  | { qtype: 'ordering'; order: string[] }
  /** one answer per part, in order, each in its part's type (short answer, numerical, multiple choice) */
  | { qtype: 'multianswer'; parts: (Response | null)[] }
  /** calculated and simple calculated: a number for the student's variant (from 1) */
  | { qtype: 'calculated'; variant: number; text: string; unit?: string }
  /** calculated multiple choice: the chosen choice ids for the student's variant */
  | { qtype: 'calculatedmulti'; variant: number; choices: string[] };

/** 'notanswered': nothing to grade (Moodle's "Not answered", no mark); 'none': the question takes no answer. */
export type GradedState = 'right' | 'partial' | 'wrong' | 'needsgrading' | 'notanswered' | 'none';

export interface Graded {
  /** 0..1 of the question's mark, or null when a teacher grades it (essay) or it takes no answer */
  fraction: number | null;
  state: GradedState;
  /** feedback for the answer given (HTML), as Moodle shows it under "specific feedback" */
  feedback: string[];
}

/** How numbers are written on the Moodle site (its language pack). English: 9.81 and 1,000. */
export interface NumberFormat { decimal: string; thousands: string }
export const ENGLISH_NUMBERS: NumberFormat = { decimal: '.', thousands: ',' };
export const DANISH_NUMBERS: NumberFormat = { decimal: ',', thousands: '.' };

/** Moodle's question_state::graded_state_for_fraction. */
export function stateFor(fraction: number): GradedState {
  if (fraction < 0.000001) return 'wrong';
  if (fraction > 0.999999) return 'right';
  return 'partial';
}

const blank = (html: string) => !html.replace(/<[^>]*>/g, '').trim();

// ---------- short answer: Moodle's compare_string_with_wildcard ----------

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
export function matchesWildcard(response: string, pattern: string, ignoreCase: boolean): boolean {
  const norm = (s: string) => s.normalize('NFC');
  // runs of unescaped * are one wildcard; \* is a literal star
  const bits = norm(pattern).split(/(?<!\\)\*+/).map((b) => escapeRe(b.replace(/\\\*/g, '*')));
  const re = new RegExp(`^${bits.join('.*')}$`, ignoreCase ? 'iu' : 'u');
  return re.test(norm(response).trim());
}

// ---------- numerical: Moodle's qtype_numerical_answer_processor::apply_units ----------

/** The number and unit in a response, as Moodle reads them. multiplier is null when the unit isn't one of the question's. */
/** The unit settings numerical and the calculated types share. */
type UnitsQ = Pick<Extract<QuestionContent, { qtype: 'numerical' }>, 'unitMode' | 'units' | 'unitsLeft' | 'unitDisplay' | 'unitPenalty'>;

export function readNumber(
  q: UnitsQ, text: string, separateUnit: string | undefined, fmt: NumberFormat,
): { value: number | null; multiplier: number | null; unit: string } {
  if (!text.trim()) return { value: null, multiplier: null, unit: '' };
  let r = text.replace(/ /g, '');
  r = r.replace(/(?:e|E|(?:x|\*|×)10(?:\^|\*\*))([+-]?\d+)/g, 'e$1');
  if (r.includes('.') || (r.match(/,/g) ?? []).length > 1) r = r.replace(/,/g, '');
  else r = r.split(fmt.thousands).join('').split(fmt.decimal).join('.').replace(/,/g, '.');
  const num = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[-+]?\\d+)?';
  const m = r.match(new RegExp(q.unitsLeft ? `${num}$` : `^${num}`));
  if (!m) return { value: null, multiplier: null, unit: '' };
  let unit = q.unitsLeft ? r.slice(0, r.length - m[0].length) : r.slice(m[0].length);
  if (separateUnit !== undefined) unit = separateUnit;
  // Moodle's units: only when the question uses them
  const units = q.unitMode === 'none' ? [] : q.units;
  const known = units.find((u) => u.name.trim() === unit);
  return { value: Number(m[0]), multiplier: known ? 1 / known.multiplier : null, unit };
}

/** Moodle's nominal tolerance, with its tiny epsilon so 0.1 + 0.2 still matches 0.3. */
function withinTolerance(answer: string, tolerance: number, value: number): boolean {
  if (answer.trim() === '*') return true;
  const a = Number(answer.trim().replace(',', '.'));
  const eps = 1e-14;
  const tol = tolerance + eps * Math.max(Math.abs(tolerance), Math.abs(a), eps);
  return a - tol <= value && value <= a + tol;
}

/**
 * Moodle's qtype_numerical_question::grade_response: the first answer the number (in the answers' unit, or as typed)
 * falls within, less the unit penalty when the unit isn't right.
 */
function gradeNumber(q: UnitsQ, answers: { fraction: number; feedback: string; within: (v: number) => boolean }[], text: string, unit: string | undefined, fmt: NumberFormat): Graded {
  const none: Graded = { fraction: 0, state: 'wrong', feedback: [] };
  const separate = q.unitMode === 'required' && q.unitDisplay !== 'input';
  const { value, multiplier } = readNumber(q, text, separate ? unit ?? '' : undefined, fmt);
  if (value === null) return none;
  const scaled = multiplier !== null ? value * multiplier : value;
  const hit = answers.find((a) => a.within(scaled) || a.within(value));
  if (!hit) return none;
  const unitRight = multiplier !== null && hit.within(multiplier * value);
  let f = hit.fraction;
  // Moodle's apply_unit_penalty: Quizby's "required" units are Moodle's "out of the response's mark"
  if (!unitRight && q.unitMode === 'required' && q.units.length) f = Math.max(0, f - q.unitPenalty * f);
  return { fraction: f, state: stateFor(f), feedback: blank(hit.feedback) ? [] : [hit.feedback] };
}

// ---------- one response ----------

/**
 * Whether there's anything to grade (Moodle's is_gradable_response). An answer with nothing in it isn't wrong:
 * Moodle gives it no mark at all ("Not answered").
 */
export function isAnswered(q: QuestionContent, r: Response | null): boolean {
  if (!r) return false;
  switch (r.qtype) {
    case 'multichoice': return r.choices.length > 0;
    case 'truefalse': return r.value !== null;
    case 'shortanswer': case 'numerical': case 'essay': case 'calculated': return r.text.trim() !== '';
    case 'calculatedmulti': return r.choices.length > 0;
    case 'match': return Object.values(r.pairs).some((v) => v.trim() !== '');
    case 'gapselect': case 'ddwtos': case 'ddimageortext': return r.gaps.some((g) => g !== '');
    case 'ddmarker': return markersPlaced(r) > 0;
    // an ordering always has an order, so Moodle always grades it
    case 'ordering': return true;
    case 'multianswer': return q.qtype === 'multianswer' && q.parts.some((p, i) => isAnswered(clozePartQuestion(p), r.parts[i] ?? null));
  }
  return false;
}

export function gradeResponse(q: QuestionContent, r: Response | null, fmt: NumberFormat = ENGLISH_NUMBERS): Graded {
  const none: Graded = { fraction: 0, state: 'wrong', feedback: [] };
  // an essay nobody wrote is not answered, as in Moodle; only a written one waits for a teacher
  if (!['description', 'randomsamatch'].includes(q.qtype) && !isAnswered(q, r)) {
    return { fraction: null, state: 'notanswered', feedback: [] };
  }
  switch (q.qtype) {
    case 'description':
      return { fraction: null, state: 'none', feedback: [] };
    case 'essay':
      return { fraction: null, state: 'needsgrading', feedback: [] };
    case 'multichoice': {
      const chosen = r && r.qtype === 'multichoice' ? r.choices : [];
      const picked = q.choices.filter((c) => chosen.includes(c.id));
      const feedback = picked.map((c) => c.feedback).filter((f) => !blank(f));
      if (q.single) {
        // the chosen answer's weight, which may be negative
        const f = picked[0]?.fraction ?? 0;
        return { fraction: f, state: stateFor(f), feedback };
      }
      const f = Math.min(Math.max(0, picked.reduce((s, c) => s + c.fraction, 0)), 1);
      return { fraction: f, state: stateFor(f), feedback };
    }
    case 'truefalse': {
      if (!r || r.qtype !== 'truefalse' || r.value === null) return none;
      const f = r.value === q.correct ? 1 : 0;
      const fb = r.value ? q.feedbackTrue : q.feedbackFalse;
      return { fraction: f, state: stateFor(f), feedback: blank(fb) ? [] : [fb] };
    }
    case 'shortanswer': {
      const text = r && r.qtype === 'shortanswer' ? r.text : '';
      if (!text.trim()) return none;
      const hit = q.answers.find((a) => matchesWildcard(text, a.text, !q.caseSensitive));
      if (!hit) return none;
      return { fraction: hit.fraction, state: stateFor(hit.fraction), feedback: blank(hit.feedback) ? [] : [hit.feedback] };
    }
    case 'numerical': {
      if (!r || r.qtype !== 'numerical') return none;
      return gradeNumber(q, q.answers.map((a) => ({ fraction: a.fraction, feedback: a.feedback, within: (v: number) => withinTolerance(a.value, a.tolerance, v) })), r.text, r.unit, fmt);
    }
    case 'calculated':
    case 'calculatedsimple': {
      if (!r || r.qtype !== 'calculated') return none;
      const answers = workedAnswers(q, r.variant, fmt.decimal);
      return gradeNumber(q, answers.map((a) => ({ fraction: a.fraction, feedback: a.feedback, within: (v: number) => withinWorked(a, v) })), r.text, r.unit, fmt);
    }
    case 'calculatedmulti': {
      const chosen = r && r.qtype === 'calculatedmulti' ? r.choices : [];
      const filled = filledQuestion(q, r && r.qtype === 'calculatedmulti' ? r.variant : 1, fmt.decimal).choices;
      const picked = q.choices.filter((c) => chosen.includes(c.id));
      const feedback = picked.map((c) => filled.find((x) => x.id === c.id)?.feedback ?? '').filter((f) => !blank(f));
      const f = q.single ? picked[0]?.fraction ?? 0 : Math.min(Math.max(0, picked.reduce((s, c) => s + c.fraction, 0)), 1);
      return { fraction: f, state: stateFor(f), feedback };
    }
    case 'match': {
      const stems = q.pairs.filter((p) => !p.extra && !blank(p.text));
      if (!stems.length) return none;
      const given = r && r.qtype === 'match' ? r.pairs : {};
      const right = stems.filter((p) => (given[p.id] ?? '').trim() !== '' && given[p.id].trim() === p.answer.trim()).length;
      const f = right / stems.length;
      return { fraction: f, state: stateFor(f), feedback: [] };
    }
    case 'gapselect':
    case 'ddwtos':
    case 'ddimageortext': {
      const rights = gapRights(q, r);
      if (!rights.length) return none;
      const f = rights.filter(Boolean).length / rights.length;
      return { fraction: f, state: stateFor(f), feedback: [] };
    }
    case 'ordering': {
      const f = gradeOrder(q, r && r.qtype === 'ordering' ? r.order : q.items.map((i) => i.id));
      return { fraction: f, state: stateFor(f), feedback: [] };
    }
    case 'multianswer':
      return gradeCloze(q, r, fmt);
    case 'ddmarker': {
      if (!q.zones.length) return none;
      // Moodle's get_num_parts_right: markers left outside every zone count against the student
      const f = markerHits(q, r).size / Math.max(q.zones.length, markersPlaced(r));
      return { fraction: f, state: stateFor(f), feedback: [] };
    }
    default:
      // random short-answer matching is drawn by Moodle
      return { fraction: null, state: 'none', feedback: [] };
  }
}

// ---------- behaviours: one question over its tries ----------

export type Behaviour = 'deferredfeedback' | 'immediatefeedback' | 'interactive';

/** How many tries a question gets: one, or (interactive) one more than it has hints. */
export const triesFor = (q: QuestionContent, behaviour: Behaviour) => (behaviour === 'interactive' ? q.hints.length + 1 : 1);

/**
 * Moodle's is_complete_response: whether a try counts. Under immediate and interactive feedback an incomplete answer
 * is "invalid" when checked: it uses no try, and Moodle asks for the rest.
 */
export function isComplete(q: QuestionContent, r: Response | null, fmt: NumberFormat = ENGLISH_NUMBERS): boolean {
  if (!r || !isAnswered(q, r)) return false;
  switch (r.qtype) {
    case 'numerical':
    case 'calculated': {
      if (q.qtype !== 'numerical' && q.qtype !== 'calculated' && q.qtype !== 'calculatedsimple') return false;
      // as Moodle's qtype_numerical_question::is_complete_response
      const usesUnits = q.unitMode !== 'none' && q.units.length > 0;
      const separate = q.unitMode === 'required' && q.unitDisplay !== 'input' && usesUnits;
      const { value, unit } = readNumber(q, r.text, undefined, fmt);
      if (value === null) return false;
      const typedUnitAllowed = usesUnits && !separate; // Moodle's UNITINPUT
      if (!typedUnitAllowed && unit !== '') return false;
      if (separate && !r.unit) return false;
      if ((fmt.thousands === '.' || fmt.thousands === ',') && r.text.includes(fmt.thousands)) return false;
      return true;
    }
    case 'match': return q.qtype === 'match' && q.pairs.filter((p) => !p.extra && !blank(p.text)).every((p) => (r.pairs[p.id] ?? '').trim() !== '');
    case 'gapselect': case 'ddwtos': case 'ddimageortext': return (q.qtype === 'gapselect' || q.qtype === 'ddwtos' || q.qtype === 'ddimageortext') && gapAnswers(q).every((_, i) => (r.gaps[i] ?? '') !== '');
    case 'multianswer': return q.qtype === 'multianswer' && q.parts.every((p, i) => isComplete(clozePartQuestion(p), r.parts[i] ?? null, fmt));
    default: return true;
  }
}

/**
 * The mark for a question after the student's tries (each a checked response, in order), as Moodle's behaviours
 * work it out. Interactive: each earlier valid try costs the question's penalty; an incomplete try costs nothing;
 * matching, gaps and Cloze count back part by part (qbehaviour_interactivecountback and the types' compute_final_grade).
 */
export function gradeTries(q: QuestionContent, tries: Response[], behaviour: Behaviour, fmt: NumberFormat = ENGLISH_NUMBERS): Graded {
  if (!tries.length) return gradeResponse(q, null, fmt);
  const last = gradeResponse(q, tries[tries.length - 1], fmt);
  if (behaviour !== 'interactive' || last.fraction === null) return last;
  const penalty = 'penalty' in q ? q.penalty : 1;
  const total = triesFor(q, behaviour);

  // Which checks used a try (complete answers), and where the question ended: at the first right one, at the last
  // allowed try, or (quiz submitted with tries left) at the final answer, which still counts.
  const valid = tries.filter((t) => isComplete(q, t, fmt));
  const rightAt = valid.findIndex((t) => gradeResponse(q, t, fmt).state === 'right');
  const endedAt = rightAt !== -1 ? rightAt : valid.length >= total ? total - 1 : -1;
  const lastTry = tries[tries.length - 1];
  const finishing = endedAt === -1 && !isComplete(q, lastTry, fmt);
  // the responses countback looks at: the valid tries up to the end, plus an unchecked final answer
  const counted = endedAt !== -1 ? valid.slice(0, endedAt + 1) : finishing ? [...valid, lastTry] : valid;
  const final = endedAt !== -1 ? valid[endedAt] : lastTry;
  const g = gradeResponse(q, final, fmt);

  if (q.qtype === 'match' || q.qtype === 'gapselect' || q.qtype === 'ddwtos' || q.qtype === 'ddimageortext') {
    const rights = counted.map((t) => (q.qtype === 'match'
      ? q.pairs.filter((p) => !p.extra && !blank(p.text)).map((p) => t.qtype === 'match' && (t.pairs[p.id] ?? '').trim() !== '' && t.pairs[p.id].trim() === p.answer.trim())
      : gapRights(q, t)));
    const n = rights[0]?.length ?? 0;
    let sum = 0;
    for (let k = 0; k < n; k++) {
      let lastWrong = -1;
      let finallyRight = false;
      rights.forEach((r, i) => { if (!r[k]) { lastWrong = i; finallyRight = false; } else finallyRight = true; });
      if (finallyRight) sum += Math.max(0, 1 - (lastWrong + 1) * penalty);
    }
    // the state is the answer's own, the mark the countback's (Moodle: "Correct", mark 0.67)
    return { ...g, fraction: n ? sum / n : 0 };
  }
  if (q.qtype === 'multianswer') return { ...g, fraction: clozeCountback(q, counted, fmt) };
  if (q.qtype === 'ddmarker') return { ...g, fraction: markerCountback(q, counted, penalty) };

  // everything else: the ending answer, less a penalty per valid try before it
  const used = endedAt !== -1 ? endedAt : valid.length;
  return { ...g, fraction: Math.max(0, (g.fraction ?? 0) - used * penalty) };
}

// ---------- the right answer, as the review shows it ----------

/** The right answer in words, for "The right answer is …" in the review. */
export function rightAnswer(q: QuestionContent, variant = 1): string {
  const text = (h: string) => h.replace(/<[^>]*>/g, '').trim();
  switch (q.qtype) {
    case 'multichoice': return q.choices.filter((c) => (q.single ? c.fraction >= 0.9999999 : c.fraction > 0)).map((c) => text(c.text)).join(', ');
    case 'truefalse': return q.correct ? 'true' : 'false';
    case 'shortanswer': return q.answers.find((a) => a.fraction >= 0.9999999)?.text ?? '';
    case 'numerical': {
      const a = q.answers.find((x) => x.fraction >= 0.9999999);
      const unit = q.unitMode !== 'none' ? q.units[0]?.name ?? '' : '';
      return a ? (q.unitsLeft ? `${unit} ${a.value}` : `${a.value} ${unit}`).trim() : '';
    }
    case 'match': return q.pairs.filter((p) => !p.extra && !blank(p.text)).map((p) => `${text(p.text)} → ${p.answer}`).join('; ');
    case 'gapselect': case 'ddwtos': {
      const words = gapAnswers(q).map((id) => q.choices.find((c) => c.id === id)?.text ?? '');
      let i = 0;
      return text(q.text.replace(/\[\[\d+\]\]/g, () => `[${words[i++] ?? ''}]`));
    }
    case 'ordering': return q.items.map((it) => text(it.text)).join(', ');
    case 'ddimageortext': return q.drops.map((d, i) => `${d.label.trim() || i + 1} → ${q.drags.find((g) => g.id === d.dragId)?.label ?? ''}`).join('; ');
    case 'ddmarker': return q.zones.map((z, i) => `${i + 1} → ${q.markers.find((m) => m.id === z.markerId)?.label ?? ''}`).join('; ');
    case 'multianswer': return q.parts.map((p, i) => `${i + 1}: ${rightAnswer(clozePartQuestion(p))}`).join('; ');
    case 'calculated': case 'calculatedsimple': {
      // Moodle's get_correct_response: the first right answer, printed in its format, with the first unit
      const a = workedAnswers(q, variant).find((x) => x.fraction >= 0.9999999 && x.value !== '*' && x.value !== null);
      if (!a || a.value === '*' || a.value === null) return '';
      const n = formatNumber(a.value, a.fmt);
      const unit = q.unitMode !== 'none' ? q.units[0]?.name ?? '' : '';
      return (q.unitsLeft ? `${unit} ${n}` : `${n} ${unit}`).trim();
    }
    case 'calculatedmulti': {
      const filled = filledQuestion(q, variant).choices;
      return q.choices.filter((c) => (q.single ? c.fraction >= 0.9999999 : c.fraction > 0)).map((c) => filled.find((x) => x.id === c.id)?.text ?? '').join(', ');
    }
    default: return '';
  }
}

// ---------- pass 9: gaps, ordering and Cloze ----------

type GapQ = Extract<QuestionContent, { qtype: 'gapselect' | 'ddwtos' | 'ddimageortext' }>;
type MarkerQ = Extract<QuestionContent, { qtype: 'ddmarker' }>;
type OrderingQ = Extract<QuestionContent, { qtype: 'ordering' }>;
type ClozeQ = Extract<QuestionContent, { qtype: 'multianswer' }>;

/** The right choice for each gap, in text order: [[n]] is choice n. Drag onto an image: each drop zone's label. */
export const gapAnswers = (q: GapQ) => (q.qtype === 'ddimageortext'
  ? q.drops.map((d) => d.dragId)
  : [...q.text.matchAll(/\[\[(\d+)\]\]/g)].map((m) => q.choices[Number(m[1]) - 1]?.id ?? ''));

/** Per gap: is it right? (Moodle's gapselect get_num_parts_right) */
function gapRights(q: GapQ, r: Response | null): boolean[] {
  const want = gapAnswers(q);
  const got = r && (r.qtype === 'gapselect' || r.qtype === 'ddwtos' || r.qtype === 'ddimageortext') ? r.gaps : [];
  return want.map((id, i) => !!id && got[i] === id);
}

/** Moodle's qtype_ordering_question::grade_response, every grading type. */
export function gradeOrder(q: OrderingQ, current: string[]): number {
  // with a random or contiguous selection, the right order is of the items shown
  const correct = q.items.map((i) => i.id).filter((id) => current.includes(id));
  let right = 0;
  let total = 0;
  const g = q.grading;
  if (g === 'ALL_OR_NOTHING' || g === 'ABSOLUTE_POSITION') {
    correct.forEach((id, p) => { if (current[p] === id) right++; total++; });
    if (g === 'ALL_OR_NOTHING' && right < total) right = 0;
  } else if (g === 'RELATIVE_NEXT_EXCLUDE_LAST' || g === 'RELATIVE_NEXT_INCLUDE_LAST') {
    const next = (ids: string[], last: boolean) => {
      const out = new Map<string, string>();
      const n = last ? ids.length : ids.length - 1;
      for (let i = 0; i < n; i++) out.set(ids[i], i + 1 < ids.length ? ids[i + 1] : '0');
      return out;
    };
    const last = g === 'RELATIVE_NEXT_INCLUDE_LAST';
    const cur = next(current, last);
    for (const [id, nxt] of next(correct, last)) { if (cur.has(id) && cur.get(id) === nxt) right++; total++; }
  } else if (g === 'RELATIVE_ONE_PREVIOUS_AND_NEXT' || g === 'RELATIVE_ALL_PREVIOUS_AND_NEXT') {
    const all = g === 'RELATIVE_ALL_PREVIOUS_AND_NEXT';
    const around = (ids: string[]) => {
      const out = new Map<string, { prev: string[]; next: string[] }>();
      ids.forEach((id, i) => {
        const prev = ids.slice(0, i).reverse();
        const next = ids.slice(i + 1);
        out.set(id, all ? { prev, next } : { prev: [prev[0] ?? '0'], next: [next[0] ?? '0'] });
      });
      return out;
    };
    const cur = around(current);
    for (const [id, want] of around(correct)) {
      const c = cur.get(id);
      if (c) {
        right += c.prev.filter((x) => want.prev.includes(x)).length;
        right += c.next.filter((x) => want.next.includes(x)).length;
      }
      total += want.prev.length + want.next.length;
    }
  } else if (g === 'LONGEST_ORDERED_SUBSET' || g === 'LONGEST_CONTIGUOUS_SUBSET') {
    const contiguous = g === 'LONGEST_CONTIGUOUS_SUBSET';
    const positions = current.map((id) => correct.indexOf(id));
    // Moodle's get_ordered_subsets, including that it iterates over a copy of the subsets it extends
    let subsets: number[][] = [];
    positions.forEach((value, p) => {
      let isNew = true;
      const added: number[][] = [];
      const snapshot = subsets.map((x) => x.slice());
      snapshot.forEach((subset, si) => {
        const end = positions[subset[subset.length - 1]];
        if (value === end + 1) { isNew = false; subsets[si].push(p); }
        else if (contiguous) { /* not contiguous: ignored */ }
        else if (value > end) { isNew = false; added.push(subset.slice()); subsets[si].push(p); }
      });
      if (isNew) added.push([p]);
      if (added.length) subsets = [...subsets, ...added];
    });
    let best = 1;
    let bestLen = 0;
    for (const s of subsets) if (s.length > best) { best = s.length; bestLen = s.length; }
    right = bestLen;
    total = current.length;
  } else if (g === 'RELATIVE_TO_CORRECT') {
    const count = correct.length - 1;
    correct.forEach((id, p) => {
      const cp = current.indexOf(id);
      if (cp !== -1) { const score = count - Math.abs(p - cp); if (score > 0) right += score; }
      total += count;
    });
  }
  return total === 0 ? 0 : right / total;
}

/** A Cloze part as the question type Moodle makes of it, so it is graded by the same rules. */
export function clozePartQuestion(p: ClozePart): QuestionContent {
  const base = { name: '', text: '', textFiles: [], generalFeedback: '', defaultMark: p.weight, hints: [], penalty: 0 };
  if (p.kind === 'shortanswer') return { ...base, qtype: 'shortanswer', caseSensitive: p.caseSensitive, answers: p.answers.map((a) => ({ ...a, fraction: Math.max(0, a.fraction) })) };
  if (p.kind === 'numerical') {
    return { ...base, qtype: 'numerical', unitMode: 'none', units: [], unitPenalty: 1, unitDisplay: 'input', unitsLeft: false,
      answers: p.answers.map((a) => ({ id: a.id, value: a.text, tolerance: a.tolerance, fraction: Math.max(0, a.fraction), feedback: a.feedback })) };
  }
  return { ...base, qtype: 'multichoice', single: p.kind === 'multichoice', shuffle: p.shuffle, numbering: 'none', correctFeedback: '', partialFeedback: '', incorrectFeedback: '',
    choices: p.answers.map((a) => ({ id: a.id, text: a.text, fraction: a.fraction, feedback: a.feedback })) };
}

/** Moodle's qtype_multianswer combine_states. */
function combineStates(a: GradedState | null, b: GradedState): GradedState {
  if (a === null) return b;
  const blankOrWrong = (s: GradedState) => s === 'notanswered' || s === 'wrong';
  if (a === 'notanswered' && b === 'notanswered') return 'notanswered';
  if (blankOrWrong(a) && blankOrWrong(b)) return 'wrong';
  if (a === 'right' && b === 'right') return 'right';
  return 'partial';
}

export function gradeCloze(q: ClozeQ, r: Response | null, fmt: NumberFormat): Graded {
  const given = r && r.qtype === 'multianswer' ? r.parts : [];
  let state: GradedState | null = null;
  let sum = 0;
  let max = 0;
  const feedback: string[] = [];
  q.parts.forEach((p, i) => {
    max += p.weight;
    const sub = gradeResponse(clozePartQuestion(p), given[i] ?? null, fmt);
    if (sub.state === 'notanswered') { state = combineStates(state, 'notanswered'); return; }
    sum += (sub.fraction ?? 0) * p.weight;
    feedback.push(...sub.feedback);
    state = combineStates(state, stateFor(sub.fraction ?? 0));
  });
  if (!max) return { fraction: null, state: 'none', feedback };
  if (state === 'notanswered') return { fraction: null, state: 'notanswered', feedback };
  return { fraction: sum / max, state: state ?? 'wrong', feedback };
}

/** Moodle's qtype_multianswer compute_final_grade: each part counts from the last try that changed it. */
function clozeCountback(q: ClozeQ, tries: Response[], fmt: NumberFormat): number | null {
  let sum = 0;
  let max = 0;
  q.parts.forEach((p, i) => {
    max += p.weight;
    const sq = clozePartQuestion(p);
    let last = '';
    let lastChange = 0;
    let fraction = 0;
    tries.forEach((t, idx) => {
      const sub = t.qtype === 'multianswer' ? t.parts[i] ?? null : null;
      const key = JSON.stringify(sub && isAnswered(sq, sub) ? sub : null);
      if (key === last || (last === '' && key === 'null')) return;
      last = key;
      lastChange = idx;
      fraction = gradeResponse(sq, sub, fmt).fraction ?? 0;
    });
    sum += p.weight * Math.max(0, fraction - lastChange * q.penalty);
  });
  return sum === 0 ? null : sum / max;
}

// ---------- pass 10: drag and drop markers ----------

/** How many markers the student put on the picture (Moodle's total_number_of_items_dragged). */
export function markersPlaced(r: Response | null): number {
  return r?.qtype === 'ddmarker' ? Object.values(r.markers).reduce((n, list) => n + list.length, 0) : 0;
}

/**
 * Moodle's choose_hits: which zones got one of their marker, as zone index → "marker copy". A copy counts for one zone
 * only; zones with fewest candidate copies choose first.
 */
export function markerHits(q: MarkerQ, r: Response | null): Map<number, string> {
  const placed = r?.qtype === 'ddmarker' ? r.markers : {};
  const all: [number, number[]][] = [];
  q.zones.forEach((z, zi) => {
    const hits: number[] = [];
    (placed[z.markerId] ?? []).forEach(([x, y], item) => { if (inZone(z, Math.round(x), Math.round(y))) hits.push(item); });
    if (hits.length) all.push([zi, hits]);
  });
  all.sort((a, b) => a[1].length - b[1].length);
  const chosen = new Map<number, string>();
  for (const [zi, hits] of all) {
    for (const item of hits) {
      const key = `${q.zones[zi].markerId} ${item}`;
      if (![...chosen.values()].includes(key)) { chosen.set(zi, key); break; }
    }
  }
  return chosen;
}

/** Moodle's qtype_ddmarker_question::compute_final_grade: zone by zone, a penalty per try before it was last hit for good. */
function markerCountback(q: MarkerQ, tries: Response[], penalty: number): number {
  let maxPlaced = 0;
  const since = new Map<number, number>();
  tries.forEach((t, i) => {
    maxPlaced = Math.max(maxPlaced, markersPlaced(t));
    const hits = markerHits(q, t);
    for (const zi of hits.keys()) if (!since.has(zi)) since.set(zi, i);
    for (const zi of [...since.keys()]) if (!hits.has(zi)) since.delete(zi);
  });
  const lost = [...since.values()].reduce((a, b) => a + b, 0) * penalty;
  return (since.size - lost) / Math.max(maxPlaced, q.zones.length);
}
