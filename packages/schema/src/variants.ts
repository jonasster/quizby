import { evaluate, fillText, formulaError, FormulaError, num, wildcardNames, type AnswerFormat, type PhpValue } from './calculated';
import type { QuestionContent, QuestionProblem } from './questions';

/**
 * The calculated types' variants: each student gets one set of the wildcards' values, as Moodle's
 * qtype_calculated_dataset_loader picks them (variant n is every wildcard's n-th value; there are as many variants as
 * the wildcard with the fewest values has). Follows question/type/calculated/question.php, © Moodle Pty Ltd and
 * contributors, GPL v3 or later. Part of Quizby, GPL v3 or later.
 */

export type CalculatedQ = Extract<QuestionContent, { qtype: 'calculated' | 'calculatedsimple' | 'calculatedmulti' }>;
export const isCalculated = (q: QuestionContent): q is CalculatedQ =>
  q.qtype === 'calculated' || q.qtype === 'calculatedsimple' || q.qtype === 'calculatedmulti';

const FORMULA_IN_TEXT = /\{=([^{}]*(?:\{[A-Za-z][A-Za-z0-9\-_\s]*\}[^{}]*)*)\}/g;
const formulasIn = (text: string) => [...text.matchAll(FORMULA_IN_TEXT)].map((m) => m[1]);

/** Every formula the question works out: the answers' (calculated) or the choices' {=…} (multiple choice), and the text's. */
export function formulasOf(q: CalculatedQ): string[] {
  const answers = q.qtype === 'calculatedmulti'
    ? q.choices.flatMap((c) => formulasIn(c.text))
    : q.answers.map((a) => a.formula.trim()).filter((f) => f && f !== '*');
  return [...answers, ...formulasIn(q.text)];
}

/** The wildcards the answers need (Moodle's "mandatory" ones). */
export function usedWildcards(q: CalculatedQ): string[] {
  const answers = q.qtype === 'calculatedmulti' ? q.choices.map((c) => c.text) : q.answers.map((a) => a.formula);
  return [...new Set(answers.flatMap(wildcardNames))];
}

/** How many variants there are: the fewest values any wildcard has. */
export function variantCount(q: CalculatedQ): number {
  return q.wildcards.length ? Math.min(...q.wildcards.map((w) => w.values.length)) : 0;
}

/** Variant n (from 1): each wildcard's n-th value, by name. */
export function variantValues(q: CalculatedQ, n: number): Record<string, string> {
  return Object.fromEntries(q.wildcards.map((w) => [w.name, w.values[n - 1] ?? '']));
}

/** A variant to show for a preview seed, as Moodle picks one at random. */
export const variantFor = (q: CalculatedQ, seed: number) => {
  const n = variantCount(q);
  return n ? (Math.abs(Math.floor(seed)) % n) + 1 : 0;
};

export function calculatedProblems(q: CalculatedQ): QuestionProblem[] {
  const problems: QuestionProblem[] = [];
  const used = usedWildcards(q);
  const names = new Set(q.wildcards.map((w) => w.name));
  if (!used.length || !q.wildcards.length) problems.push('noWildcards');
  if (used.some((n) => !names.has(n))) problems.push('unknownWildcard');
  if (q.wildcards.some((w) => !w.values.length)) problems.push('noValues');
  const formulas = formulasOf(q);
  if (formulas.some((f) => formulaError(f))) problems.push('badFormula');
  else if (!problems.includes('unknownWildcard')) {
    const n = variantCount(q);
    outer: for (let v = 1; v <= n; v++) {
      const values = variantValues(q, v);
      for (const f of formulas) {
        try { evaluate(f, values); } catch (e) {
          if (e instanceof FormulaError) { problems.push('formulaFails'); break outer; }
          throw e;
        }
      }
    }
  }
  const formats = q.qtype === 'calculatedmulti' ? q.choices : q.answers;
  if (formats.some((a) => a.format === 'significant' && a.length < 1)) problems.push('badLength');
  return problems;
}

/** One calculated answer worked out for a variant: its value (or '*'), and how it is shown. */
export interface WorkedAnswer {
  id: string;
  value: PhpValue | '*' | null;
  fraction: number;
  feedback: string;
  tolerance: number;
  toleranceType: 'relative' | 'nominal' | 'geometric';
  fmt: AnswerFormat;
}

/** The answers of a calculated (or simple calculated) question for a variant, as Moodle's calculate_all_expressions. */
export function workedAnswers(q: Extract<CalculatedQ, { qtype: 'calculated' | 'calculatedsimple' }>, variant: number, decimal = '.'): WorkedAnswer[] {
  const values = variantValues(q, variant);
  return q.answers.map((a) => {
    const fmt = { format: a.format, length: a.length };
    let value: WorkedAnswer['value'] = null;
    if (a.formula.trim() === '*') value = '*';
    else {
      try { value = evaluate(a.formula, values); } catch { value = null; }
    }
    return { id: a.id, value, fraction: a.fraction, feedback: fillText(a.feedback, values, fmt, decimal), tolerance: a.tolerance, toleranceType: a.toleranceType, fmt };
  });
}

/** Moodle's get_tolerance_interval for a worked answer (PHP's precision 14 sets the tiny epsilon). */
export function toleranceInterval(answer: number, tolerance: number, type: WorkedAnswer['toleranceType']): [number, number] {
  const eps = 1e-14;
  if (type === 'relative') {
    const range = Math.abs(answer) * (Math.abs(tolerance) + eps);
    return [answer - range, answer + range];
  }
  if (type === 'nominal') {
    const t = tolerance + eps * Math.max(Math.abs(tolerance), Math.abs(answer), eps);
    return [answer - t, answer + t];
  }
  const q = 1 + Math.abs(Math.abs(tolerance) + eps);
  return answer < 0 ? [answer * q, answer / q] : [answer / q, answer * q];
}

export const withinWorked = (a: WorkedAnswer, value: number) => {
  if (a.value === '*') return true;
  if (a.value === null) return false;
  const [lo, hi] = toleranceInterval(num(a.value), a.tolerance, a.toleranceType);
  return lo <= value && value <= hi;
};

/** The question's text parts filled in for a variant: text, general feedback and hints; and the choices' texts. */
export function filledQuestion(q: CalculatedQ, variant: number, decimal = '.') {
  const values = variantValues(q, variant);
  return {
    values,
    text: fillText(q.text, values, undefined, decimal),
    generalFeedback: fillText(q.generalFeedback, values, undefined, decimal),
    hints: q.hints.map((h) => fillText(h, values, undefined, decimal)),
    choices: q.qtype === 'calculatedmulti'
      ? q.choices.map((c) => ({ id: c.id, text: fillText(c.text, values, c, decimal), feedback: fillText(c.feedback, values, c, decimal) }))
      : [],
  };
}
