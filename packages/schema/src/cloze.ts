import { newId } from './ids';
import type { ClozePart } from './questions';

/**
 * Moodle's Cloze codes, {weight:TYPE:answers}, written from Quizby's parts and read back on import. Teachers never
 * see this syntax: the editor works on parts, and the text holds {#n} where the n-th part goes.
 * Syntax: Moodle docs, "Embedded Answers (Cloze) question type".
 */

/** Characters Moodle reads as syntax inside an answer or its feedback, escaped with a backslash. */
const special = /[\\}#~/"]/g;
export const escapeCloze = (s: string) => s.replace(special, (c) => `\\${c}`);
const unescape = (s: string) => s.replace(/\\(.)/g, '$1');

const TYPE_CODE: Record<string, (p: ClozePart) => string> = {
  shortanswer: (p) => (p.caseSensitive ? 'SHORTANSWER_C' : 'SHORTANSWER'),
  numerical: () => 'NUMERICAL',
  multichoice: (p) => `MULTICHOICE${p.display === 'vertical' ? '_V' : p.display === 'horizontal' ? '_H' : ''}${p.shuffle ? (p.display === 'dropdown' ? '_S' : 'S') : ''}`,
  multiresponse: (p) => `MULTIRESPONSE${p.display === 'horizontal' ? '_H' : ''}${p.shuffle ? (p.display === 'horizontal' ? 'S' : '_S') : ''}`,
};

const pct = (f: number) => {
  if (f >= 0.9999995) return '=';
  if (Math.abs(f) < 0.0000005) return '';
  return `%${Math.round(f * 1e5) / 1e3}%`;
};

/** One part as Moodle's code, e.g. {1:SHORTANSWER:=Copenhagen~%50%Kobenhavn#Nearly}. */
export function clozeCode(p: ClozePart): string {
  const answers = p.answers.map((a) => {
    const text = p.kind === 'numerical' ? `${a.text.trim()}:${a.tolerance}` : escapeCloze(a.text);
    return `${pct(a.fraction)}${text}${a.feedback ? `#${escapeCloze(a.feedback)}` : ''}`;
  });
  return `{${p.weight}:${TYPE_CODE[p.kind](p)}:${answers.join('~')}}`;
}

/** The question text with every {#n} replaced by its part's code: what Moodle XML and child questions carry. */
export function clozeText(text: string, parts: ClozePart[]): string {
  return text.replace(/\{#(\d+)\}/g, (all, n) => (parts[Number(n) - 1] ? clozeCode(parts[Number(n) - 1]) : all));
}

const KIND: Record<string, Partial<ClozePart> & { kind: ClozePart['kind'] }> = {
  SHORTANSWER: { kind: 'shortanswer' }, SA: { kind: 'shortanswer' }, MW: { kind: 'shortanswer' },
  SHORTANSWER_C: { kind: 'shortanswer', caseSensitive: true }, SAC: { kind: 'shortanswer', caseSensitive: true }, MWC: { kind: 'shortanswer', caseSensitive: true },
  NUMERICAL: { kind: 'numerical' }, NM: { kind: 'numerical' },
  MULTICHOICE: { kind: 'multichoice' }, MC: { kind: 'multichoice' },
  MULTICHOICE_V: { kind: 'multichoice', display: 'vertical' }, MCV: { kind: 'multichoice', display: 'vertical' },
  MULTICHOICE_H: { kind: 'multichoice', display: 'horizontal' }, MCH: { kind: 'multichoice', display: 'horizontal' },
  MULTICHOICE_S: { kind: 'multichoice', shuffle: true }, MCS: { kind: 'multichoice', shuffle: true },
  MULTICHOICE_VS: { kind: 'multichoice', display: 'vertical', shuffle: true }, MCVS: { kind: 'multichoice', display: 'vertical', shuffle: true },
  MULTICHOICE_HS: { kind: 'multichoice', display: 'horizontal', shuffle: true }, MCHS: { kind: 'multichoice', display: 'horizontal', shuffle: true },
  MULTIRESPONSE: { kind: 'multiresponse', display: 'vertical' }, MR: { kind: 'multiresponse', display: 'vertical' },
  MULTIRESPONSE_H: { kind: 'multiresponse', display: 'horizontal' }, MRH: { kind: 'multiresponse', display: 'horizontal' },
  MULTIRESPONSE_S: { kind: 'multiresponse', display: 'vertical', shuffle: true }, MRS: { kind: 'multiresponse', display: 'vertical', shuffle: true },
  MULTIRESPONSE_HS: { kind: 'multiresponse', display: 'horizontal', shuffle: true }, MRHS: { kind: 'multiresponse', display: 'horizontal', shuffle: true },
};

/** Split on a character that isn't escaped. */
const splitUnescaped = (s: string, ch: string) => {
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) { cur += s[i] + s[i + 1]; i++; continue; }
    if (s[i] === ch) { out.push(cur); cur = ''; continue; }
    cur += s[i];
  }
  out.push(cur);
  return out;
};

/**
 * Moodle Cloze text into Quizby's: the text with {#n} markers and the parts. Codes Quizby doesn't know are left in
 * the text as they are, and reported.
 */
export function parseCloze(text: string): { text: string; parts: ClozePart[]; unknown: string[] } {
  const parts: ClozePart[] = [];
  const unknown: string[] = [];
  const out = text.replace(/\{(\d*):([A-Z_]+):((?:\\.|[^\\}])*)\}/g, (all, w, type, body) => {
    const kind = KIND[type];
    if (!kind) { unknown.push(type); return all; }
    const answers = splitUnescaped(body, '~').filter((a) => a.length).map((raw) => {
      let rest = raw;
      let fraction = 0;
      if (rest.startsWith('=')) { fraction = 1; rest = rest.slice(1); } else {
        const m = rest.match(/^%(-?\d+(?:\.\d+)?)%/);
        if (m) { fraction = Number(m[1]) / 100; rest = rest.slice(m[0].length); }
      }
      const [answer, ...fb] = splitUnescaped(rest, '#');
      let textPart = unescape(answer);
      let tolerance = 0;
      if (kind.kind === 'numerical') {
        const [value, tol] = textPart.split(':');
        textPart = value.trim();
        tolerance = Math.abs(Number(tol) || 0);
      }
      return { id: newId(), text: textPart, fraction, feedback: unescape(fb.join('#')), tolerance };
    });
    parts.push({ id: newId(), weight: Math.max(1, Number(w) || 1), caseSensitive: false, display: 'dropdown', shuffle: false, ...kind, answers });
    return `{#${parts.length}}`;
  });
  return { text: out, parts, unknown };
}
