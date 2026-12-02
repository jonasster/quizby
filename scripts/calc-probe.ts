// Pass 11: Quizby's formula evaluator and number printing against Moodle's own (tools/moodle/probe_calc.php).
// A few thousand cases, fixed and drawn from a seeded random source, so a run is repeatable.
//   pnpm moodle:calc            (both versions)
//   pnpm moodle:calc 503        (one version)

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { evaluate, fillText, formatNumber, formulaError, phpFloatString, phpRound, phpString, type PhpValue } from '../packages/schema/src/index.ts';

const root = resolve(import.meta.dirname, '..');
const versions = process.argv.slice(2).length ? process.argv.slice(2) : ['405', '503'];
const outDir = join(root, 'test-results');
mkdirSync(outDir, { recursive: true });
const win = process.platform === 'win32';
const linuxPath = (p: string) => (win ? p.replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`).replace(/\\/g, '/') : p);
const run = (script: string, ...args: string[]) => {
  const cmd = ['bash', linuxPath(join(root, 'tools/moodle', script)), ...args];
  const [bin, argv] = win ? ['wsl', ['-d', process.env.QUIZBY_WSL_DISTRO ?? 'Ubuntu-24.04', '--', ...cmd]] : [cmd[0], cmd.slice(1)];
  return execFileSync(bin, argv, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
};

// a small seeded random source (mulberry32)
let seed = 20261130;
const rnd = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(l: T[]) => l[Math.floor(rnd() * l.length)];
const randInt = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));

type Case =
  | { kind: 'eval'; formula: string; values: Record<string, string> }
  | { kind: 'format'; x: string; length: number; format: 1 | 2 }
  | { kind: 'text'; text: string; values: Record<string, string>; length?: number; format?: 1 | 2 }
  | { kind: 'check'; formula: string }
  | { kind: 'round'; x: string; places: number };

/** a number with a few digits at some size, often a tie like 2.5 or 0.125 */
function someNumber(): number {
  const r = rnd();
  if (r < 0.3) return (randInt(-99999, 99999) / 10 ** randInt(0, 6)) * (rnd() < 0.2 ? 10 ** randInt(1, 9) : 1);
  if (r < 0.5) return (randInt(1, 199) / 8) * (rnd() < 0.5 ? -1 : 1) * 10 ** randInt(-4, 4);
  if (r < 0.8) return (rnd() - 0.5) * 10 ** randInt(-9, 12);
  return pick([0, 1, -1, 0.5, 1.5, 2.5, 0.05, 0.005, 1.005, 2.675, 99.5, 999.95, 9.995, 0.0001, 1e-7, 123456789, 0.1 + 0.2, 1 / 3, 2 / 3]);
}

const cases: Case[] = [];
for (let i = 0; i < 1500; i++) {
  const format = rnd() < 0.5 ? 1 : 2;
  cases.push({ kind: 'format', x: String(someNumber()), length: format === 1 ? randInt(0, 9) : randInt(1, 9), format });
}
for (let i = 0; i < 600; i++) cases.push({ kind: 'round', x: String(someNumber()), places: randInt(-3, 6) });

const FORMULAS = [
  '2*({a}+{b})', '{a}+{b}', '{a}-{b}', '{a}*{b}', '{a}/{b}', '{a}/{b}*{b}', '{a}%{b}', '{a}**2', '{a}**{b}', '-{a}**2', '2**-{b}',
  'sqrt({a})', 'sqrt({a}*{a}+{b}*{b})', 'pow({a},3)', 'pow({b},0.5)', 'exp({b}/10)', 'log({a})', 'log({a},2)', 'log10(abs({a}))',
  'sin({a})', 'cos({a})+tan({b})', 'atan2({a},{b})', 'asin({b}/100)', 'deg2rad({a})', 'rad2deg({b})', 'pi()*{a}*{a}',
  'round({a}/{b},2)', 'round({a}*{b},-1)', 'floor({a}/{b})', 'ceil({a}/{b})', 'fmod({a},{b})', 'abs({b})', 'min({a},{b})', 'max({a},{b},1)',
  '{a}>{b}', '{a}>{b}?{a}:{b}', '{a}==2.5', '!{a}', '({a}+1)*({b}-1)/({a}-{b}+0.5)', '{a}*1e3', '1/3*{a}', '0.1+0.2-{a}+{a}',
  '{a}<=>{b}', '~{b}', '{a}<<2', 'decbin(abs({b}))', 'bindec(101)', 'sinh({b}/50)', 'expm1(0.001)', 'log1p({a})', 'is_nan(sqrt({b}))',
];
for (let i = 0; i < 900; i++) {
  const v = () => {
    const d = randInt(0, 3);
    return (randInt(-500, 500) / 10 ** d).toFixed(d);
  };
  cases.push({ kind: 'eval', formula: pick(FORMULAS), values: { a: v(), b: v() } });
}
for (const formula of [
  ...FORMULAS, 'system(1)', '{a}^2', 'sin()', 'min(1)', 'round(1,2,3)', 'pi(2)', '(1)(2)', '1 // 2', '1/*2*/', '#1', 'a+1', '{a}{b}', '2{a}',
  '1e', '1.2.3', '((1)', '1)', '', '1 ? 2 : 3 ? 4 : 5', '1<2<3', '1=2', '$x', 'sqrt(-1)', 'log(-1)', '012', '08', '1 ?: 2', 'SIN(1)',
  '{a} + {my var}', 'sin(0)', 'sqrt(0)+1', 'round(0)', 'pow(2,0)', 'max(0,0)', 'pi()', 'pi( )', '(0)', '()', 'sin((1))', '{a}-{b-c}', 'max(1,2,3,4,5)', 'abs(-1,2)', 'log(1,2,3)', 'fmod(1)', '-(-{a})', '+{a}', '--{a}', '{a}--', '1 . 2',
]) cases.push({ kind: 'check', formula });
for (const [text, length, format] of [
  ['A rectangle {a} by {b} has perimeter {=2*({a}+{b})}.', undefined, undefined],
  ['{a} and {= {a} + 1 } and {c}', undefined, undefined],
  ['{={a}/{b}} rounded: {=round({a}/{b}, 3)}', 3, 2],
  ['{={a}*{b}}', 2, 1],
  ['{=sqrt({b})} {=1/0}', 4, 1],
  ['{a}{b}{={a}}{={b}}', 0, 1],
] as [string, number | undefined, 1 | 2 | undefined][]) {
  for (let i = 0; i < 8; i++) cases.push({ kind: 'text', text, values: { a: (randInt(-99, 99) / 10).toFixed(1), b: String(randInt(-20, 20)) }, length, format });
}

const ours = (c: Case): { str?: string; type?: string; error?: boolean } => {
  try {
    switch (c.kind) {
      case 'eval': {
        const v: PhpValue = evaluate(c.formula, c.values);
        return { type: v.t === 'bool' ? 'boolean' : v.t, str: phpString(v) };
      }
      case 'format': return { str: formatNumber({ t: 'float', v: Number(c.x) }, { format: c.format === 1 ? 'decimals' : 'significant', length: c.length }) };
      case 'text': return { str: fillText(c.text, c.values, c.format ? { format: c.format === 1 ? 'decimals' : 'significant', length: c.length ?? 0 } : undefined, '.', true) };
      case 'check': return { str: formulaError(c.formula) ? 'error' : 'ok' };
      case 'round': return { str: phpFloatString(phpRound(Number(c.x), c.places)) };
    }
  } catch {
    return { error: true };
  }
};

const input = join(outDir, 'calc-cases.jsonl');
writeFileSync(input, cases.map((c) => JSON.stringify(c)).join('\n') + '\n');
let failed = 0;
for (const v of versions) {
  const lines = run('probe_calc.sh', linuxPath(input), v).trim().split('\n').filter((l) => l.startsWith('{'));
  if (lines.length !== cases.length) throw new Error(`Moodle ${v} answered ${lines.length} of ${cases.length} cases`);
  const wrong: string[] = [];
  cases.forEach((c, i) => {
    const theirs = JSON.parse(lines[i]);
    const mine = ours(c);
    // the decbin-style functions give PHP strings; Quizby keeps numbers that print the same
    const same = theirs.error ? !!mine.error : !mine.error && theirs.str === mine.str && (!theirs.type || theirs.type === mine.type || (theirs.type === 'string' && mine.type === 'int'));
    if (!same) wrong.push(`${JSON.stringify(c)}\n    Moodle ${JSON.stringify(theirs)}\n    Quizby ${JSON.stringify(mine)}`);
  });
  console.log(`Moodle ${v}: ${cases.length - wrong.length} of ${cases.length} cases match`);
  for (const w of wrong.slice(0, 40)) console.log(`  ${w}`);
  failed += wrong.length;
}
process.exit(failed ? 1 : 0);
