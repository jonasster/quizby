/**
 * Calculated questions: formulas with wildcards like {a}, worked out the way Moodle works them out. Moodle runs the
 * formula through PHP's eval after checking it (question/type/calculated/questiontype.php,
 * qtype_calculated_find_formula_errors) and prints numbers with PHP's own rules (question.php,
 * qtype_calculated_variable_substituter::format_float). This is a small PHP expression evaluator for the same subset,
 * with PHP's number printing and rounding, so the preview shows and grades what Moodle will.
 * Follows Moodle's code, © Moodle Pty Ltd and contributors, GPL v3 or later. Part of Quizby, GPL v3 or later.
 */

// ---------- exact decimals ----------

/** A double's exact decimal value: digits (no leading zeros, '' for zero) with the point after `point` of them. */
interface Exact { neg: boolean; digits: string; point: number }

function exact(x: number): Exact {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const hi = view.getUint32(0);
  const lo = view.getUint32(4);
  const neg = hi >>> 31 === 1;
  const e = (hi >>> 20) & 0x7ff;
  let m = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let exp: number;
  if (e === 0) exp = -1074;
  else { m |= 1n << 52n; exp = e - 1075; }
  if (m === 0n) return { neg, digits: '', point: 0 };
  let digits: string;
  let point: number;
  if (exp >= 0) { digits = (m << BigInt(exp)).toString(); point = digits.length; }
  else { digits = (m * 5n ** BigInt(-exp)).toString(); point = digits.length + exp; }
  const stripped = digits.replace(/0+$/, '');
  return { neg, digits: stripped, point };
}

/** Rounds to `keep` digits (counted from the first digit; may be 0 or less), half to even as C's printf does. */
function roundDigits(d: Exact, keep: number): Exact {
  if (keep >= d.digits.length) return d;
  if (keep < 0) return { ...d, digits: '', point: d.point };
  const kept = d.digits.slice(0, keep);
  const rest = d.digits.slice(keep);
  const last = keep > 0 ? Number(kept[keep - 1]) : 0;
  const up = rest[0] > '5' || (rest[0] === '5' && (/[1-9]/.test(rest.slice(1)) || last % 2 === 1));
  if (!up) return { ...d, digits: kept.replace(/0+$/, '') };
  // add one at the last kept place
  const n = (BigInt(kept || '0') + 1n).toString();
  const grew = n.length > kept.length;
  return { neg: d.neg, digits: n.replace(/0+$/, ''), point: d.point + (grew ? 1 : 0) };
}

/** PHP's sprintf('%.nF', x): exactly rounded, ties to even. */
export function phpFixed(x: number, n: number): string {
  if (Number.isNaN(x)) return 'NaN';
  if (!Number.isFinite(x)) return x < 0 ? '-Inf' : 'Inf';
  const r = roundDigits(exact(x), exact(x).point + n);
  let int = '';
  let frac = '';
  if (r.point > 0) { int = r.digits.slice(0, r.point).padEnd(r.point, '0'); frac = r.digits.slice(r.point); }
  else frac = '0'.repeat(-r.point) + r.digits;
  frac = frac.padEnd(n, '0').slice(0, n);
  return `${r.neg ? '-' : ''}${int || '0'}${n > 0 ? `.${frac}` : ''}`;
}

/** PHP's string for a float (precision 14): 0.3, 1.0E+15, 1.0E-5, -0, NAN, INF. */
export function phpFloatString(x: number): string {
  if (Number.isNaN(x)) return 'NAN';
  if (!Number.isFinite(x)) return x < 0 ? '-INF' : 'INF';
  if (x === 0) return Object.is(x, -0) ? '-0' : '0';
  const r = roundDigits(exact(x), 14);
  const sign = r.neg ? '-' : '';
  const e = r.point - 1; // decimal exponent of the first digit
  if (e < -4 || e >= 14) {
    const mant = r.digits.length > 1 ? `${r.digits[0]}.${r.digits.slice(1)}` : `${r.digits}.0`;
    return `${sign}${mant}E${e < 0 ? '-' : '+'}${Math.abs(e)}`;
  }
  if (r.point <= 0) return `${sign}0.${'0'.repeat(-r.point)}${r.digits}`;
  if (r.point >= r.digits.length) return sign + r.digits.padEnd(r.point, '0');
  return `${sign}${r.digits.slice(0, r.point)}.${r.digits.slice(r.point)}`;
}

// ---------- PHP values ----------

/** A PHP value as eval leaves it: an int, a float or a bool (Quizby needs no strings). */
export type PhpValue = { t: 'int'; v: number } | { t: 'float'; v: number } | { t: 'bool'; v: boolean };

const int = (v: number): PhpValue => ({ t: 'int', v });
const float = (v: number): PhpValue => ({ t: 'float', v });
const bool = (v: boolean): PhpValue => ({ t: 'bool', v });
export const num = (p: PhpValue): number => (p.t === 'bool' ? (p.v ? 1 : 0) : p.v);
/** int arithmetic that stays an int while PHP's would (64-bit; past 2^53 Quizby goes to float early). */
const intOr = (r: number) => (Number.isSafeInteger(r) ? int(r) : float(r));
const toInt = (p: PhpValue) => {
  const n = num(p);
  if (!Number.isFinite(n)) throw new FormulaError('number');
  return Math.trunc(n);
};

/** PHP's string for a value, as `(string)` and echo give it. */
export function phpString(p: PhpValue): string {
  if (p.t === 'bool') return p.v ? '1' : '';
  if (p.t === 'int') return String(p.v);
  return phpFloatString(p.v);
}

/** PHP 8.3's round(): pre-rounds to 15 significant digits, then half away from zero (math.c _php_math_round). */
export function phpRound(value: number, places = 0): number {
  if (!Number.isFinite(value) || value === 0) return value;
  const pow10 = (p: number) => (p < 0 || p > 22 ? 10 ** p : Number(`1e${p}`));
  const helper = (v: number) => (v >= 0 ? Math.floor(v + 0.5) : Math.ceil(v - 0.5));
  const precisionPlaces = 14 - Math.floor(Math.log10(Math.abs(value)));
  const f1 = pow10(Math.abs(places));
  let tmp: number;
  if (precisionPlaces > places && precisionPlaces - 15 < places) {
    const use = precisionPlaces;
    const basic = use >= 0 ? value * pow10(Math.abs(use)) : value / pow10(Math.abs(use));
    tmp = helper(basic);
    const back = Math.abs(places - use);
    tmp /= pow10(back);
  } else {
    tmp = places >= 0 ? value * f1 : value / f1;
    if (Math.abs(tmp) >= 1e15) return value;
  }
  tmp = helper(tmp);
  if (Math.abs(places) < 23) tmp = places > 0 ? tmp / f1 : tmp * f1;
  return tmp;
}

// ---------- formulas ----------

export class FormulaError extends Error {
  constructor(public readonly code: 'syntax' | 'function' | 'args' | 'wildcard' | 'division' | 'number', public readonly detail = '') {
    super(`${code}${detail ? `: ${detail}` : ''}`);
  }
}

/** Moodle's wildcard names: a letter, then letters, digits, -, _ or spaces. */
export const WILDCARD_RE = /\{([A-Za-z][A-Za-z0-9\-_\s]*)\}/g;
/** {=formula} in text (Moodle's FORMULAS_IN_TEXT_REGEX). */
const FORMULA_IN_TEXT_RE = /\{=([^{}]*(?:\{[A-Za-z][A-Za-z0-9\-_\s]*\}[^{}]*)*)\}/g;

/** The wildcard names a text or formula uses, in order of first use. */
export function wildcardNames(text: string): string[] {
  return [...new Set([...text.matchAll(WILDCARD_RE)].map((m) => m[1]))];
}

/** The functions Moodle lets formulas use, with how many arguments each takes. */
const FUNCTIONS: Record<string, [number, number, (a: PhpValue[]) => PhpValue]> = {
  pi: [0, 0, () => float(Math.PI)],
  abs: [1, 1, ([a]) => (a.t === 'int' ? int(Math.abs(a.v)) : float(Math.abs(num(a))))],
  acos: [1, 1, ([a]) => float(Math.acos(num(a)))],
  acosh: [1, 1, ([a]) => float(Math.acosh(num(a)))],
  asin: [1, 1, ([a]) => float(Math.asin(num(a)))],
  asinh: [1, 1, ([a]) => float(Math.asinh(num(a)))],
  atan: [1, 1, ([a]) => float(Math.atan(num(a)))],
  atanh: [1, 1, ([a]) => float(Math.atanh(num(a)))],
  bindec: [1, 1, ([a]) => intOr(parseInt(phpString(a).replace(/[^01]/g, '') || '0', 2))],
  ceil: [1, 1, ([a]) => float(Math.ceil(num(a)))],
  cos: [1, 1, ([a]) => float(Math.cos(num(a)))],
  cosh: [1, 1, ([a]) => float(Math.cosh(num(a)))],
  // decbin and decoct give strings in PHP; Quizby keeps the digits as a number, which prints and computes the same
  decbin: [1, 1, ([a]) => intOr(Number((toInt(a) >>> 0).toString(2)))],
  decoct: [1, 1, ([a]) => intOr(Number((toInt(a) >>> 0).toString(8)))],
  deg2rad: [1, 1, ([a]) => float((num(a) / 180) * Math.PI)],
  exp: [1, 1, ([a]) => float(Math.exp(num(a)))],
  expm1: [1, 1, ([a]) => float(Math.expm1(num(a)))],
  floor: [1, 1, ([a]) => float(Math.floor(num(a)))],
  is_finite: [1, 1, ([a]) => bool(Number.isFinite(num(a)))],
  is_infinite: [1, 1, ([a]) => bool(!Number.isFinite(num(a)) && !Number.isNaN(num(a)))],
  is_nan: [1, 1, ([a]) => bool(Number.isNaN(num(a)))],
  log10: [1, 1, ([a]) => float(Math.log10(num(a)))],
  log1p: [1, 1, ([a]) => float(Math.log1p(num(a)))],
  octdec: [1, 1, ([a]) => intOr(parseInt(phpString(a).replace(/[^0-7]/g, '') || '0', 8))],
  rad2deg: [1, 1, ([a]) => float((num(a) / Math.PI) * 180)],
  sin: [1, 1, ([a]) => float(Math.sin(num(a)))],
  sinh: [1, 1, ([a]) => float(Math.sinh(num(a)))],
  sqrt: [1, 1, ([a]) => float(Math.sqrt(num(a)))],
  tan: [1, 1, ([a]) => float(Math.tan(num(a)))],
  tanh: [1, 1, ([a]) => float(Math.tanh(num(a)))],
  log: [1, 2, ([a, b]) => {
    if (!b) return float(Math.log(num(a)));
    if (num(b) <= 0) throw new FormulaError('number', 'log');
    return float(Math.log(num(a)) / Math.log(num(b)));
  }],
  round: [1, 2, ([a, b]) => float(phpRound(num(a), b ? toInt(b) : 0))],
  atan2: [2, 2, ([a, b]) => float(Math.atan2(num(a), num(b)))],
  fmod: [2, 2, ([a, b]) => float(num(a) % num(b))],
  pow: [2, 2, ([a, b]) => power(a, b)],
  min: [2, Infinity, (args) => args.reduce((m, x) => (compare(x, m) < 0 ? x : m))],
  max: [2, Infinity, (args) => args.reduce((m, x) => (compare(x, m) > 0 ? x : m))],
};

function power(a: PhpValue, b: PhpValue): PhpValue {
  const r = num(a) ** num(b);
  return a.t !== 'float' && b.t !== 'float' && num(b) >= 0 ? intOr(r) : float(r);
}
const compare = (a: PhpValue, b: PhpValue) => (num(a) < num(b) ? -1 : num(a) > num(b) ? 1 : 0);
/** PHP's truthiness: anything but zero (NAN counts as true). */
const truthy = (p: PhpValue) => num(p) !== 0;

type Tok = { k: 'num'; v: PhpValue } | { k: 'var'; name: string } | { k: 'id'; name: string } | { k: 'op'; v: string };

const OPS = ['===', '!==', '<=>', '**', '==', '!=', '<>', '<=', '>=', '<<', '>>', '<', '>', '+', '-', '*', '/', '%', '!', '~', '?', ':', '(', ')', ','];

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const rest = src.slice(i);
    const wc = /^\{([A-Za-z][A-Za-z0-9\-_\s]*)\}/.exec(rest);
    if (wc) { toks.push({ k: 'var', name: wc[1] }); i += wc[0].length; continue; }
    const n = /^(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (n) {
      const s = n[0];
      if (/^\d+$/.test(s)) {
        // PHP reads 012 as octal (and 08 as an error)
        if (s.length > 1 && s[0] === '0') {
          if (/[89]/.test(s)) throw new FormulaError('syntax', s);
          toks.push({ k: 'num', v: intOr(parseInt(s, 8)) });
        } else toks.push({ k: 'num', v: intOr(Number(s)) });
      } else toks.push({ k: 'num', v: float(Number(s)) });
      i += s.length;
      // PHP has no 1e or 2x
      if (/^[A-Za-z_]/.test(src.slice(i))) throw new FormulaError('syntax', src.slice(i - s.length));
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (id) { toks.push({ k: 'id', name: id[0].toLowerCase() }); i += id[0].length; continue; }
    const op = OPS.find((o) => rest.startsWith(o));
    if (!op) throw new FormulaError('syntax', rest);
    toks.push({ k: 'op', v: op });
    i += op.length;
  }
  return toks;
}

const ARGS: Record<string, 'none' | 'one' | 'oneOrTwo' | 'two' | 'twoOrMore'> = {
  pi: 'none', log: 'oneOrTwo', round: 'oneOrTwo', atan2: 'two', fmod: 'two', pow: 'two', min: 'twoOrMore', max: 'twoOrMore',
  ...Object.fromEntries(['abs', 'acos', 'acosh', 'asin', 'asinh', 'atan', 'atanh', 'bindec', 'ceil', 'cos', 'cosh', 'decbin', 'decoct',
    'deg2rad', 'exp', 'expm1', 'floor', 'is_finite', 'is_infinite', 'is_nan', 'log10', 'log1p', 'octdec', 'rad2deg', 'sin', 'sinh', 'sqrt',
    'tan', 'tanh'].map((f) => [f, 'one' as const])),
};

/**
 * Moodle's qtype_calculated_find_formula_errors: what it refuses when a formula is saved. It checks characters and
 * function calls only, so a formula can pass and still fail when it's worked out (2{a}, 1<2<3); evaluate() finds those.
 */
export function formulaError(formula: string): FormulaError | null {
  for (const bad of ['//', '/*', '#', '<?', '?>']) if (formula.includes(bad)) return new FormulaError('syntax', bad);
  let f = formula.replace(WILDCARD_RE, '1.0').replace(/ /g, '').toLowerCase();
  // the operator characters Moodle allows ('-' first, so it is literal in a character class)
  const ops = '-+/*%>:~<?=!';
  const on = `[${ops}.0-9eE]`;
  const call = new RegExp(`(^|[${ops},(])([a-z0-9_]*)\\((${on}+(,${on}+((,${on}+)+)?)?)?\\)`);
  // PHP's empty(): "" and "0" are both empty
  const empty = (s: string | undefined) => !s || s === '0';
  for (let m = call.exec(f); m; m = call.exec(f)) {
    const [whole, before, name, args, two, three] = m;
    const kind = name === '' ? 'brackets' : ARGS[name];
    if (!kind) return new FormulaError('function', name);
    const bad = kind === 'brackets' ? !!two || !args
      : kind === 'none' ? args !== undefined
        : kind === 'one' ? !empty(two) || empty(args)
          : kind === 'oneOrTwo' ? !empty(three) || empty(args)
            : kind === 'two' ? !empty(three) || empty(two)
              : empty(two);
    if (bad) return new FormulaError(kind === 'brackets' ? 'syntax' : 'args', name || whole);
    f = before ? f.split(whole).join(`${before}1.0`) : f.replace(new RegExp(`^${name}\\([^)]*\\)`), '1.0');
  }
  const left = new RegExp(`[^${ops}.0-9eE]+`).exec(f);
  return left ? new FormulaError('syntax', left[0]) : null;
}

/** Evaluates a formula with the wildcards' values, as Moodle's calculate() does. Throws FormulaError. */
export function evaluate(formula: string, values: Record<string, string>): PhpValue {
  const err = formulaError(formula);
  if (err) throw err;
  return parse(formula, (name) => {
    const v = values[name];
    if (v === undefined) throw new FormulaError('wildcard', name);
    // Moodle puts the value in brackets and lets PHP read it
    const p = parse(v.trim(), () => { throw new FormulaError('number', name); });
    return p;
  });
}

function parse(src: string, lookup: (name: string) => PhpValue): PhpValue {
  const toks = tokenize(src);
  let pos = 0;
  const peek = (v: string) => toks[pos]?.k === 'op' && (toks[pos] as { v: string }).v === v;
  const take = (v: string) => { if (!peek(v)) throw new FormulaError('syntax', v); pos++; };

  function ternary(): PhpValue {
    const cond = equality();
    if (peek('?')) {
      pos++;
      if (peek(':')) {
        pos++;
        const other = equality();
        if (peek('?')) throw new FormulaError('syntax', '?');
        return truthy(cond) ? cond : other;
      }
      const a = ternary();
      take(':');
      const b = equality();
      // PHP 8 refuses a ? b : c ? d : e without brackets
      if (peek('?')) throw new FormulaError('syntax', '?');
      return truthy(cond) ? a : b;
    }
    return cond;
  }
  function equality(): PhpValue {
    const a = relational();
    const op = ['===', '!==', '==', '!=', '<>', '<=>'].find(peek);
    if (!op) return a;
    pos++;
    const b = relational();
    if (['===', '!==', '==', '!=', '<>', '<=>'].some(peek)) throw new FormulaError('syntax', op);
    const same = a.t === b.t || (a.t !== 'bool' && b.t !== 'bool' && op.length < 3);
    switch (op) {
      case '===': return bool(a.t === b.t && num(a) === num(b));
      case '!==': return bool(!(a.t === b.t && num(a) === num(b)));
      case '==': return bool(same ? num(a) === num(b) : truthy(a) === truthy(b));
      case '<=>': return int(compare(a, b));
      default: return bool(same ? num(a) !== num(b) : truthy(a) !== truthy(b));
    }
  }
  function relational(): PhpValue {
    const a = shift();
    const op = ['<=', '>=', '<', '>'].find(peek);
    if (!op) return a;
    pos++;
    const b = shift();
    if (['<=', '>=', '<', '>'].some(peek)) throw new FormulaError('syntax', op);
    const x = num(a);
    const y = num(b);
    return bool(op === '<' ? x < y : op === '>' ? x > y : op === '<=' ? x <= y : x >= y);
  }
  function shift(): PhpValue {
    let a = additive();
    for (;;) {
      const op = ['<<', '>>'].find(peek);
      if (!op) return a;
      pos++;
      const b = additive();
      const x = BigInt.asIntN(64, BigInt(toInt(a)));
      const n = BigInt(toInt(b));
      if (n < 0n) throw new FormulaError('number', op);
      a = intOr(Number(BigInt.asIntN(64, op === '<<' ? x << n : x >> n)));
    }
  }
  function additive(): PhpValue {
    let a = multiplicative();
    for (;;) {
      const op = ['+', '-'].find(peek);
      if (!op) return a;
      pos++;
      const b = multiplicative();
      const r = op === '+' ? num(a) + num(b) : num(a) - num(b);
      a = a.t !== 'float' && b.t !== 'float' ? intOr(r) : float(r);
    }
  }
  function multiplicative(): PhpValue {
    let a = unary();
    for (;;) {
      const op = ['*', '/', '%'].find(peek);
      if (!op) return a;
      pos++;
      const b = unary();
      if (op === '*') {
        const r = num(a) * num(b);
        a = a.t !== 'float' && b.t !== 'float' ? intOr(r) : float(r);
      } else if (op === '/') {
        if (num(b) === 0) throw new FormulaError('division');
        const r = num(a) / num(b);
        a = a.t !== 'float' && b.t !== 'float' && Number.isInteger(r) ? intOr(r) : float(r);
      } else {
        const y = toInt(b);
        if (y === 0) throw new FormulaError('division');
        a = int(toInt(a) % y || 0);
      }
    }
  }
  function unary(): PhpValue {
    if (peek('-') || peek('+')) {
      const minus = peek('-');
      pos++;
      const a = unary();
      if (!minus) return a.t === 'bool' ? int(num(a)) : a;
      return a.t === 'float' ? float(-a.v) : intOr(-num(a) || 0);
    }
    if (peek('!')) { pos++; return bool(!truthy(unary())); }
    if (peek('~')) {
      pos++;
      const a = unary();
      return int(-toInt(a) - 1);
    }
    return pow();
  }
  function pow(): PhpValue {
    const a = primary();
    if (peek('**')) {
      pos++;
      // right-associative, and its right side may have a sign
      const b = unary();
      return power(a, b);
    }
    return a;
  }
  function primary(): PhpValue {
    const t = toks[pos];
    if (!t) throw new FormulaError('syntax', '');
    if (t.k === 'num') { pos++; return t.v; }
    if (t.k === 'var') { pos++; return lookup(t.name); }
    if (t.k === 'id') {
      pos++;
      const fn = FUNCTIONS[t.name];
      if (!fn) throw new FormulaError('function', t.name);
      take('(');
      const args: PhpValue[] = [];
      if (!peek(')')) {
        args.push(ternary());
        while (peek(',')) { pos++; args.push(ternary()); }
      }
      take(')');
      if (args.length < fn[0] || args.length > fn[1]) throw new FormulaError('args', t.name);
      return fn[2](args);
    }
    if (t.v === '(') {
      pos++;
      const v = ternary();
      take(')');
      return v;
    }
    throw new FormulaError('syntax', t.v);
  }

  const v = ternary();
  if (pos < toks.length) throw new FormulaError('syntax', toks[pos].k === 'op' ? (toks[pos] as { v: string }).v : '');
  return v;
}

// ---------- printing answers ----------

/** How a calculated answer is shown: `length` decimals, or `length` significant figures. */
export type AnswerFormat = { format: 'decimals' | 'significant'; length: number };

/**
 * Moodle's format_float: the number with `length` decimals or significant figures. Significant figures go through
 * the same float steps as Moodle's, so the last digit comes out the same; without a format, PHP's own string.
 */
export function formatNumber(x: PhpValue, fmt?: AnswerFormat, decimal = '.'): string {
  const v = num(x);
  let out: string;
  if (x.t === 'float' && Number.isNaN(v)) out = 'NAN';
  else if (x.t === 'float' && !Number.isFinite(v)) out = v < 0 ? '-INF' : 'INF';
  else if (!fmt) out = phpString(x);
  else if (fmt.format === 'decimals') out = phpFixed(v, fmt.length);
  else if (v) out = significant(v, fmt.length);
  else out = '0';
  return out.split('.').join(decimal);
}

function significant(x: number, length: number): string {
  let answer = x;
  let sign = '';
  if (answer < 0) { answer = -answer; sign = '-'; }
  let p10 = 0;
  while (answer < 1) { --p10; answer *= 10; }
  while (answer >= 1) { ++p10; answer /= 10; }
  answer = phpRound(answer, length);
  if (answer >= 1) { ++p10; answer /= 10; }
  const zeros = '00000000000000000000000000000000000000000x';
  if (-2 > p10 || 4 < p10) {
    --p10;
    const exponent = `e${p10}`;
    answer *= 10;
    if (length === 1) return sign + phpFloatString(answer) + exponent;
    let s = phpFloatString(answer);
    s += (s.length === 1 ? '.' : '') + zeros;
    return sign + s.slice(0, length + 1) + exponent;
  }
  answer *= Number(`1e${p10}`);
  if (0.1 <= answer / Number(`1e${length}`)) return sign + phpFloatString(answer);
  let s = phpFloatString(answer);
  s += (/^[0-9]*$/.test(s) ? '.' : '') + zeros;
  const oklen = length + (p10 < 1 ? 2 - p10 : 1);
  return sign + s.slice(0, oklen);
}

/**
 * Text with its wildcards and {=formulas} filled in, as Moodle's replace_expressions_in_text: formulas worked out
 * (printed with `fmt` when given), then each wildcard by its value as written. A formula that fails is left as it was
 * (strict: it throws, as Moodle does).
 */
export function fillText(text: string, values: Record<string, string>, fmt?: AnswerFormat, decimal = '.', strict = false): string {
  const withFormulas = text.replace(FORMULA_IN_TEXT_RE, (all, f: string) => {
    try {
      const err = formulaError(f);
      if (err) throw err;
      return formatNumber(evaluate(f, values), fmt, decimal);
    } catch (e) {
      // Moodle stops with an error; the preview shows the formula as written
      if (strict) throw e;
      return all;
    }
  });
  return withFormulas.replace(WILDCARD_RE, (all, name: string) => (values[name] !== undefined ? values[name].split('.').join(decimal) : all));
}

// ---------- values ----------

/** Moodle's generate_dataset_item: a value drawn evenly (or evenly on a log scale) between min and max. */
export function drawValue(w: { min: number; max: number; decimals: number; distribution: 'uniform' | 'loguniform' }, random: () => number = Math.random): string {
  const r = random();
  const v = w.distribution === 'uniform'
    ? w.min + (w.max - w.min) * r
    : Math.exp(Math.log(Math.abs(w.min)) + (Math.log(Math.abs(w.max)) - Math.log(Math.abs(w.min))) * r);
  return phpFixed(v, w.decimals);
}
