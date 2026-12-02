/**
 * Moodle only accepts these answer weights (in percent), and their negatives, on import.
 * Quizby offers them as choices instead of free numbers, so nothing gets rounded or rejected later.
 * Source: Moodle docs, "Import questions", match grades.
 */
export const MOODLE_WEIGHTS = [100, 90, 80, 75, 70, 66.666, 60, 50, 40, 33.333, 30, 25, 20, 16.666, 14.2857, 12.5, 11.111, 10, 5, 0] as const;

/**
 * The same weights as the fractions Moodle stores (7 decimals, as in question_bank::fraction_options).
 * Use these, not weight / 100: three answers at 0.33333 add up to 0.99999 and a student who gets them all
 * right scores 3.99999 of 4; at 0.3333333 Moodle rounds the total to full marks.
 */
export const MOODLE_FRACTIONS = [1, 0.9, 0.8, 0.75, 0.7, 0.6666667, 0.6, 0.5, 0.4, 0.3333333, 0.3, 0.25, 0.2, 0.1666667, 0.1428571, 0.125, 0.1111111, 0.1, 0.05, 0] as const;
const FRACTIONS = [...MOODLE_FRACTIONS, ...MOODLE_FRACTIONS.filter((w) => w > 0).map((w) => -w)];

/** True when the fraction (−1 to 1) is one Moodle accepts. Allows the rounding Moodle itself uses. */
export function isMoodleFraction(f: number): boolean {
  return FRACTIONS.some((m) => Math.abs(m - f) < 0.00001);
}

/** The accepted fraction nearest to f, for imports from tools that use other weights. */
export function nearestMoodleFraction(f: number): number {
  return FRACTIONS.reduce((best, m) => (Math.abs(m - f) < Math.abs(best - f) ? m : best), 0);
}

/** Penalties offered for "Interactive with multiple tries", as Moodle's question form does. */
export const MOODLE_PENALTIES = [1, 0.5, 0.3333333, 0.25, 0.2, 0.1, 0] as const;
