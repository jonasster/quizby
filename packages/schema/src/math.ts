/**
 * Equations. Teachers write LaTeX between \( \) (in a line) or \[ \] and $$ $$ (on a line of its own); Quizby keeps
 * it as written, which is what Moodle's MathJax filter reads. For the preview, offline, this turns the common part of
 * LaTeX into MathML, which browsers draw themselves. Anything it doesn't know is shown as written, marked, so the
 * teacher sees it; Moodle's MathJax may still draw it. Part of Quizby, GPL v3 or later.
 */

const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ',
  iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς',
  tau: 'τ', upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};
const SYMBOLS: Record<string, string> = {
  cdot: '⋅', times: '×', div: '÷', pm: '±', mp: '∓', ast: '∗', star: '⋆', circ: '∘', bullet: '∙',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝',
  ll: '≪', gg: '≫', to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔',
  mapsto: '↦', implies: '⟹', iff: '⟺', in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇',
  cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅', varnothing: '∅', forall: '∀', exists: '∃', neg: '¬', lnot: '¬', land: '∧', wedge: '∧',
  lor: '∨', vee: '∨', oplus: '⊕', otimes: '⊗', perp: '⊥', parallel: '∥', angle: '∠', triangle: '△', degree: '°',
  infty: '∞', partial: '∂', nabla: '∇', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ',
  ldots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱', dots: '…', prime: '′',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', vert: '|', Vert: '‖', mid: '∣',
  '{': '{', '}': '}', '%': '%', '$': '$', '#': '#', '&': '&', _: '_', '|': '‖',
};
/** big operators: limits go under and over them in a display equation */
const BIG: Record<string, string> = { sum: '∑', prod: '∏', coprod: '∐', int: '∫', iint: '∬', iiint: '∭', oint: '∮', bigcup: '⋃', bigcap: '⋂' };
/** written upright, as names */
const NAMED = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp',
  'lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'deg', 'dim', 'ker', 'arg', 'Pr', 'mod']);
const ACCENTS: Record<string, string> = { hat: '^', widehat: '^', bar: '¯', overline: '¯', vec: '→', overrightarrow: '→', dot: '˙', ddot: '¨', tilde: '~', widetilde: '~' };
const SPACES: Record<string, string> = { ',': '0.1667em', ':': '0.2222em', '>': '0.2222em', ';': '0.2778em', quad: '1em', qquad: '2em', ' ': '0.25em', '!': '-0.1667em' };
const FONTS: Record<string, string> = { mathbf: 'bold', mathit: 'italic', mathrm: 'normal', mathsf: 'sans-serif', mathtt: 'monospace', mathbb: 'double-struck', mathcal: 'script', boldsymbol: 'bold-italic' };

const escXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Tok = { k: 'cmd'; v: string } | { k: 'char'; v: string } | { k: 'num'; v: string };

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      const word = /^\\([A-Za-z]+)/.exec(src.slice(i));
      if (word) { toks.push({ k: 'cmd', v: word[1] }); i += word[0].length; continue; }
      toks.push({ k: 'cmd', v: src[i + 1] ?? '' });
      i += 2;
      continue;
    }
    const n = /^\d+(?:\.\d+)?/.exec(src.slice(i));
    if (n) { toks.push({ k: 'num', v: n[0] }); i += n[0].length; continue; }
    if (/\s/.test(c)) { i++; continue; }
    toks.push({ k: 'char', v: c });
    i++;
  }
  return toks;
}

/** LaTeX (the part quizzes use) as MathML; display puts limits under big operators. */
export function latexToMathml(latex: string, display = false): string {
  const toks = tokenize(latex);
  let pos = 0;
  const peekChar = (v: string) => toks[pos]?.k === 'char' && toks[pos].v === v;
  const peekCmd = (v: string) => toks[pos]?.k === 'cmd' && toks[pos].v === v;

  /** a braced group, or the next single atom */
  function arg(): string {
    if (peekChar('{')) {
      pos++;
      const inner = row(() => peekChar('}'));
      if (peekChar('}')) pos++;
      return `<mrow>${inner}</mrow>`;
    }
    return atom() ?? '<mrow></mrow>';
  }
  /** raw text of a braced group, for \text{} and \operatorname{} */
  function rawArg(): string {
    if (!peekChar('{')) return '';
    pos++;
    let depth = 1;
    let out = '';
    while (pos < toks.length) {
      const t = toks[pos++];
      if (t.k === 'char' && t.v === '{') depth++;
      if (t.k === 'char' && t.v === '}' && --depth === 0) break;
      out += t.k === 'cmd' ? (t.v.length === 1 ? t.v : `\\${t.v} `) : t.v;
    }
    return out;
  }
  function optArg(): string | null {
    if (!peekChar('[')) return null;
    pos++;
    const inner = row(() => peekChar(']'));
    if (peekChar(']')) pos++;
    return `<mrow>${inner}</mrow>`;
  }
  function delimiter(): string {
    const t = toks[pos++];
    if (!t) return '';
    if (t.k === 'char') return t.v === '.' ? '' : t.v;
    return SYMBOLS[t.v] ?? (t.v === '{' || t.v === '}' ? t.v : '');
  }
  const mo = (s: string, extra = '') => `<mo${extra}>${escXml(s)}</mo>`;

  function matrix(env: string): string {
    const rows: string[][] = [[]];
    let cell = '';
    for (;;) {
      if (pos >= toks.length) break;
      if (peekCmd('end')) { pos++; rawArg(); break; }
      if (peekChar('&')) { pos++; rows[rows.length - 1].push(cell); cell = ''; continue; }
      if (peekCmd('\\')) { pos++; rows[rows.length - 1].push(cell); cell = ''; rows.push([]); continue; }
      cell += row(() => peekChar('&') || peekCmd('\\') || peekCmd('end'));
    }
    rows[rows.length - 1].push(cell);
    const table = `<mtable${env === 'cases' ? ' columnalign="left left"' : ''}>${rows.filter((r) => r.some((c) => c)).map((r) => `<mtr>${r.map((c) => `<mtd>${c}</mtd>`).join('')}</mtr>`).join('')}</mtable>`;
    const fences: Record<string, [string, string]> = { pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', ''] };
    const f = fences[env];
    return f ? `<mrow>${mo(f[0], ' stretchy="true"')}${table}${f[1] ? mo(f[1], ' stretchy="true"') : ''}</mrow>` : table;
  }

  function atom(): string | null {
    const t = toks[pos];
    if (!t) return null;
    pos++;
    if (t.k === 'num') return `<mn>${t.v}</mn>`;
    if (t.k === 'char') {
      if (t.v === '{') {
        const inner = row(() => peekChar('}'));
        if (peekChar('}')) pos++;
        return `<mrow>${inner}</mrow>`;
      }
      if (/[A-Za-z]/.test(t.v)) return `<mi>${t.v}</mi>`;
      if (t.v === '-') return mo('−');
      if (t.v === "'") return mo('′');
      if (t.v === '~') return '<mspace width="0.25em"/>';
      return mo(t.v);
    }
    const c = t.v;
    if (c === 'frac' || c === 'dfrac' || c === 'tfrac' || c === 'cfrac') return `<mfrac>${arg()}${arg()}</mfrac>`;
    if (c === 'binom') return `<mrow>${mo('(')}<mfrac linethickness="0">${arg()}${arg()}</mfrac>${mo(')')}</mrow>`;
    if (c === 'sqrt') {
      const n = optArg();
      return n ? `<mroot>${arg()}${n}</mroot>` : `<msqrt>${arg()}</msqrt>`;
    }
    if (c === 'text' || c === 'textrm' || c === 'textit' || c === 'textbf' || c === 'mbox') return `<mtext>${escXml(rawArg())}</mtext>`;
    if (c === 'operatorname') return `<mi mathvariant="normal">${escXml(rawArg())}</mi>`;
    if (FONTS[c]) return `<mstyle mathvariant="${FONTS[c]}">${arg()}</mstyle>`.replace(/<mstyle mathvariant="([^"]+)"><mrow><mi>([^<]*)<\/mi><\/mrow><\/mstyle>/, '<mi mathvariant="$1">$2</mi>');
    if (ACCENTS[c]) return `<mover accent="true">${arg()}${mo(ACCENTS[c], ' stretchy="true"')}</mover>`;
    if (c === 'underline') return `<munder>${arg()}${mo('_', ' stretchy="true"')}</munder>`;
    if (c === 'left' || c === 'right' || c === 'big' || c === 'Big' || c === 'bigg' || c === 'Bigg' || c === 'bigl' || c === 'bigr' || c === 'Bigl' || c === 'Bigr') {
      const d = delimiter();
      return d ? mo(d, ' stretchy="true"') : '';
    }
    if (c === 'begin') {
      const env = rawArg();
      return matrix(env);
    }
    if (SPACES[c]) return `<mspace width="${SPACES[c]}"/>`;
    if (GREEK[c]) return /^[A-Z]/.test(c) ? `<mi mathvariant="normal">${GREEK[c]}</mi>` : `<mi>${GREEK[c]}</mi>`;
    if (BIG[c]) return mo(BIG[c], ' largeop="true"');
    if (NAMED.has(c)) return `<mi mathvariant="normal">${c}</mi>`;
    if (SYMBOLS[c]) return mo(SYMBOLS[c]);
    if (c === '\\') return '';
    return `<merror><mtext>\\${escXml(c)}</mtext></merror>`;
  }

  /** atoms with their scripts, until stop() */
  function row(stop: () => boolean): string {
    let out = '';
    while (pos < toks.length && !stop()) {
      if (peekChar('}')) break;
      const start = pos;
      const startTok = toks[pos];
      let base = atom();
      if (base === null) break;
      let sub: string | null = null;
      let sup: string | null = null;
      for (;;) {
        if (peekChar('_')) { pos++; sub = arg(); continue; }
        if (peekChar('^')) { pos++; sup = arg(); continue; }
        if (peekChar("'")) { pos++; sup = sup ? `<mrow>${sup}${mo('′')}</mrow>` : mo('′'); continue; }
        break;
      }
      const limits = display && startTok?.k === 'cmd' && (BIG[startTok.v] && !/int/.test(startTok.v) || startTok.v === 'lim' || startTok.v === 'max' || startTok.v === 'min');
      if (sub && sup) base = limits ? `<munderover>${base}${sub}${sup}</munderover>` : `<msubsup>${base}${sub}${sup}</msubsup>`;
      else if (sub) base = limits ? `<munder>${base}${sub}</munder>` : `<msub>${base}${sub}</msub>`;
      else if (sup) base = limits ? `<mover>${base}${sup}</mover>` : `<msup>${base}${sup}</msup>`;
      out += base;
      if (pos === start) pos++;
    }
    return out;
  }

  let body = '';
  while (pos < toks.length) {
    body += row(() => false);
    // a stray closing brace: skip it and go on
    if (pos < toks.length) pos++;
  }
  return `<math${display ? ' display="block"' : ''}><mrow>${body}</mrow></math>`;
}

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

/**
 * HTML with its equations drawn as MathML, the way Moodle's MathJax filter finds them: \( \) in a line, \[ \] and $$ $$
 * on their own. Only text between tags is looked at, and nothing inside <code> or <pre>.
 */
export function typesetMath(html: string): string {
  if (!/\\\(|\\\[|\$\$/.test(html)) return html;
  // keep code as it is
  const parts = html.split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/i);
  return parts.map((p, i) => (i % 2 === 1 ? p : p.replace(/\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$/g, (all, inline?: string, block?: string, dollars?: string) => {
    const src = inline ?? block ?? dollars ?? '';
    // an equation that spans a tag (a line break, say) is left alone
    if (/<[^>]*>/.test(src.replace(/<br\s*\/?>/gi, ' '))) return all;
    return latexToMathml(decode(src.replace(/<br\s*\/?>/gi, ' ')), inline === undefined);
  }))).join('');
}
