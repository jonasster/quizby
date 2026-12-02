import { useId, useState, type RefObject } from 'react';
import { htmlToText, MOODLE_FRACTIONS, newId, ORDERING_GRADING, textToHtml, type QuestionContent } from '@quizby/schema';
import { useI18n, type Strings } from '../i18n';
import { AutoText } from './AutoText';
import { pct } from './types';

type Gap = Extract<QuestionContent, { qtype: 'gapselect' | 'ddwtos' }>;
type Ord = Extract<QuestionContent, { qtype: 'ordering' }>;
type Cz = Extract<QuestionContent, { qtype: 'multianswer' }>;
type Set<T> = (p: Partial<T>, coalesce?: string) => void;

/** What the teacher selected in the question text (the card's text box), as plain text positions. */
function selection(ref: RefObject<HTMLTextAreaElement | null>) {
  const ta = ref.current;
  if (!ta) return null;
  const { selectionStart: a, selectionEnd: b, value } = ta;
  const word = value.slice(a, b);
  if (a === b || !word.trim()) return null;
  // keep the spaces around the selection outside the gap
  const lead = word.length - word.trimStart().length;
  const trail = word.length - word.trimEnd().length;
  return { value, a: a + lead, b: b - trail, word: word.trim() };
}

/** Renumber the markers after removing number k: [[k]] or {#k} becomes `replacement`, higher numbers drop by one. */
function renumber(text: string, open: string, close: string, k: number, replacement: string) {
  const re = new RegExp(`${open.replace(/[[{#]/g, '\\$&')}(\\d+)${close.replace(/[\]}]/g, '\\$&')}`, 'g');
  return text.replace(re, (all, n) => {
    const m = Number(n);
    if (m === k) return replacement;
    return m > k ? `${open}${m - 1}${close}` : all;
  });
}

/** The question text as students see it, with each gap or part as a chip. */
function GapLine({ text, label, re }: { text: string; label: (n: number) => string; re: RegExp }) {
  const plain = htmlToText(text);
  const bits: (string | { n: number })[] = [];
  let last = 0;
  for (const m of plain.matchAll(re)) {
    bits.push(plain.slice(last, m.index), { n: Number(m[1]) });
    last = (m.index ?? 0) + m[0].length;
  }
  bits.push(plain.slice(last));
  return (
    <p className="gap-line">
      {bits.map((b, i) => (typeof b === 'string' ? <span key={i}>{b}</span> : <span key={i} className="gap-chip">{label(b.n)}</span>))}
    </p>
  );
}

// ---------- select missing words, drag and drop into text ----------

export function GapBody({ q, set, textRef }: { q: Gap; set: Set<Gap>; textRef: RefObject<HTMLTextAreaElement | null> }) {
  const { t, f } = useI18n();
  const [hint, setHint] = useState(false);
  const plain = htmlToText(q.text);
  const used = (k: number) => [...plain.matchAll(/\[\[(\d+)\]\]/g)].map((m) => Number(m[1])).indexOf(k);
  // a new question starts with one empty word; the first gap takes its place
  const placeholder = q.choices.length === 1 && !q.choices[0].text && used(1) === -1;

  const makeGap = () => {
    const sel = selection(textRef);
    if (!sel) { setHint(true); return; }
    setHint(false);
    const choices = placeholder ? [] : q.choices;
    const n = choices.length + 1;
    const text = `${sel.value.slice(0, sel.a)}[[${n}]]${sel.value.slice(sel.b)}`;
    set({ text: textToHtml(text), choices: [...choices, { id: newId(), text: sel.word, group: 1, ...(q.qtype === 'ddwtos' ? { infinite: false } : {}) }] as Gap['choices'] });
  };
  const remove = (i: number) => {
    const k = i + 1;
    set({ text: textToHtml(renumber(plain, '[[', ']]', k, q.choices[i].text)), choices: q.choices.filter((_, j) => j !== i) as Gap['choices'] });
  };
  const put = (i: number, patch: Partial<Gap['choices'][number]>, key?: string) =>
    set({ choices: q.choices.map((c, j) => (j === i ? { ...c, ...patch } : c)) as Gap['choices'] }, key);

  return (
    <div className="answers">
      <p className="help">{q.qtype === 'ddwtos' ? t.gapHowDrag : t.gapHow}</p>
      <div><button type="button" className="btn btn-small" onMouseDown={(e) => e.preventDefault()} onClick={makeGap}>{t.makeGap}</button></div>
      {hint && <p className="qproblems" role="status">{t.selectFirst}</p>}
      <div className="gap-preview" aria-label={t.gapPreview}>
        <span className="label">{t.gapPreview}</span>
        <GapLine text={q.text} re={/\[\[(\d+)\]\]/g} label={(n) => q.choices[n - 1]?.text || f(t.gapN, { n })} />
      </div>
      {!placeholder && (
        <fieldset className="answer-key">
          <legend className="label">{t.gapChoices}</legend>
          <p className="help">{t.gapGroupHelp}</p>
          <ol className="key-list">
            {q.choices.map((c, i) => {
              const at = used(i + 1);
              return (
                <li key={c.id} className={at !== -1 ? 'right' : ''}>
                  <div className="key-row">
                    <input className="key-text" value={c.text} aria-label={`${t.gapChoices} ${i + 1}`} onChange={(e) => put(i, { text: e.target.value }, `gw-${c.id}`)} />
                    <span className="help">{at !== -1 ? f(t.gapChoiceUsed, { n: at + 1 }) : t.gapChoiceExtra}</span>
                    <label className="inline-field">{t.gapGroup}
                      <select value={c.group} onChange={(e) => put(i, { group: Number(e.target.value) })}>
                        {Array.from({ length: 8 }, (_, g) => <option key={g + 1} value={g + 1}>{g + 1}</option>)}
                      </select>
                    </label>
                    {q.qtype === 'ddwtos' && (
                      <label className="check"><input type="checkbox" checked={'infinite' in c && !!c.infinite} onChange={(e) => put(i, { infinite: e.target.checked } as never)} /> {t.gapInfinite}</label>
                    )}
                    <button type="button" className="icon-btn" aria-label={f(t.removeWord, { word: c.text })} title={f(t.removeWord, { word: c.text })}
                      disabled={q.choices.length <= 1} onClick={() => remove(i)}>✕</button>
                  </div>
                </li>
              );
            })}
          </ol>
          <button type="button" className="btn btn-quiet btn-small"
            onClick={() => set({ choices: [...q.choices, { id: newId(), text: '', group: 1, ...(q.qtype === 'ddwtos' ? { infinite: false } : {}) }] as Gap['choices'] })}>+ {t.addWrongWord}</button>
        </fieldset>
      )}
    </div>
  );
}

// ---------- ordering ----------

const GRADING_LABEL: Record<(typeof ORDERING_GRADING)[number], keyof Strings> = {
  ALL_OR_NOTHING: 'gradeAllOrNothing', ABSOLUTE_POSITION: 'gradeAbsolute', RELATIVE_NEXT_EXCLUDE_LAST: 'gradeNextExclude',
  RELATIVE_NEXT_INCLUDE_LAST: 'gradeNextInclude', RELATIVE_ONE_PREVIOUS_AND_NEXT: 'gradeOnePrevNext', RELATIVE_ALL_PREVIOUS_AND_NEXT: 'gradeAllPrevNext',
  LONGEST_ORDERED_SUBSET: 'gradeLongestOrdered', LONGEST_CONTIGUOUS_SUBSET: 'gradeLongestContiguous', RELATIVE_TO_CORRECT: 'gradeRelative',
};

export function OrderingBody({ q, set }: { q: Ord; set: Set<Ord> }) {
  const { t, f } = useI18n();
  const uid = useId();
  const items = q.items;
  const move = (i: number, d: number) => {
    const next = items.slice();
    [next[i], next[i + d]] = [next[i + d], next[i]];
    set({ items: next });
  };
  return (
    <div className="answers">
      <p className="help">{t.orderHow}</p>
      <ol className="order-list">
        {items.map((it, i) => (
          <li key={it.id} className="order-row">
            <span className="order-num" aria-hidden="true">{i + 1}</span>
            <AutoText single className="choice-text" value={it.text} placeholder={f(t.orderItem, { n: i + 1 })} aria-label={f(t.orderItem, { n: i + 1 })}
              onChange={(html) => set({ items: items.map((x, j) => (j === i ? { ...x, text: html } : x)) }, `oi-${it.id}`)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const next = items.slice(); next.splice(i + 1, 0, { id: newId(), text: '' }); set({ items: next }); } }} />
            <button type="button" className="icon-btn" disabled={i === 0} aria-label={t.moveUp} onClick={() => move(i, -1)}>↑</button>
            <button type="button" className="icon-btn" disabled={i === items.length - 1} aria-label={t.moveDown} onClick={() => move(i, 1)}>↓</button>
            <button type="button" className="icon-btn" disabled={items.length <= 2} aria-label={f(t.removeItem, { n: i + 1 })} onClick={() => set({ items: items.filter((_, j) => j !== i) })}>✕</button>
          </li>
        ))}
      </ol>
      <button type="button" className="btn btn-quiet btn-small add-choice" onClick={() => set({ items: [...items, { id: newId(), text: '' }] })}>+ {t.addItem}</button>
      <div className="more-grid">
        <div className="field span2">
          <label htmlFor={`og-${uid}`}>{t.orderGrading}</label>
          <select id={`og-${uid}`} value={q.grading} onChange={(e) => set({ grading: e.target.value as Ord['grading'] })}>
            {ORDERING_GRADING.map((g) => <option key={g} value={g}>{t[GRADING_LABEL[g]]}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`ol-${uid}`}>{t.orderLayout}</label>
          <select id={`ol-${uid}`} value={q.layout} onChange={(e) => set({ layout: e.target.value as Ord['layout'] })}>
            <option value="vertical">{t.layoutVertical}</option><option value="horizontal">{t.layoutHorizontal}</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor={`os-${uid}`}>{t.orderSelect}</label>
          <select id={`os-${uid}`} value={q.select} onChange={(e) => set({ select: e.target.value as Ord['select'] })}>
            <option value="all">{t.selectAll}</option><option value="random">{t.selectRandom}</option><option value="contiguous">{t.selectContiguous}</option>
          </select>
        </div>
        {q.select !== 'all' && (
          <div className="field">
            <label htmlFor={`oc-${uid}`}>{t.selectCount}</label>
            <input id={`oc-${uid}`} type="number" min={2} max={items.length} value={q.selectCount} onChange={(e) => set({ selectCount: Math.max(2, Math.min(items.length, Number(e.target.value) || 2)) })} />
          </div>
        )}
        <div className="field">
          <label htmlFor={`on-${uid}`}>{t.numbering}</label>
          <select id={`on-${uid}`} value={q.numbering} onChange={(e) => set({ numbering: e.target.value as Ord['numbering'] })}>
            <option value="none">{t.numberingNone}</option><option value="abc">a, b, c</option><option value="ABCD">A, B, C</option>
            <option value="123">1, 2, 3</option><option value="iii">i, ii, iii</option><option value="IIII">I, II, III</option>
          </select>
        </div>
        <label className="check span2"><input type="checkbox" checked={q.showGrading} onChange={(e) => set({ showGrading: e.target.checked })} /> {t.showGrading}</label>
      </div>
    </div>
  );
}

// ---------- Cloze ----------

type Part = Cz['parts'][number];

export function ClozeBody({ q, set, textRef }: { q: Cz; set: Set<Cz>; textRef: RefObject<HTMLTextAreaElement | null> }) {
  const { t, f } = useI18n();
  const [hint, setHint] = useState(false);
  const plain = htmlToText(q.text);
  const usedParts = [...plain.matchAll(/\{#(\d+)\}/g)].map((m) => Number(m[1]));
  const placeholder = q.parts.length === 1 && !usedParts.includes(1) && !q.parts[0].answers.some((a) => a.text.trim());
  /** the mark follows the weights, as Moodle keeps it */
  const setParts = (parts: Part[], text = q.text, key?: string) => set({ parts, text, defaultMark: parts.reduce((s, p) => s + p.weight, 0) }, key);

  const makePart = () => {
    const sel = selection(textRef);
    if (!sel) { setHint(true); return; }
    setHint(false);
    const parts = placeholder ? [] : q.parts;
    const n = parts.length + 1;
    const text = `${sel.value.slice(0, sel.a)}{#${n}}${sel.value.slice(sel.b)}`;
    const part: Part = { id: newId(), kind: 'shortanswer', weight: 1, caseSensitive: false, display: 'dropdown', shuffle: false,
      answers: [{ id: newId(), text: sel.word, fraction: 1, feedback: '', tolerance: 0 }] };
    setParts([...parts, part], textToHtml(text));
  };
  const remove = (i: number) => {
    const right = q.parts[i].answers.find((a) => a.fraction >= 0.999999)?.text ?? '';
    setParts(q.parts.filter((_, j) => j !== i), textToHtml(renumber(plain, '{#', '}', i + 1, right)));
  };
  const putPart = (i: number, patch: Partial<Part>, key?: string) => setParts(q.parts.map((p, j) => (j === i ? { ...p, ...patch } : p)), q.text, key);

  return (
    <div className="answers">
      <p className="help">{t.clozeHow}</p>
      <div><button type="button" className="btn btn-small" onMouseDown={(e) => e.preventDefault()} onClick={makePart}>{t.makePart}</button></div>
      {hint && <p className="qproblems" role="status">{t.selectFirst}</p>}
      <div className="gap-preview" aria-label={t.gapPreview}>
        <span className="label">{t.gapPreview}</span>
        <GapLine text={q.text} re={/\{#(\d+)\}/g} label={(n) => f(t.partN, { n })} />
      </div>
      {!placeholder && q.parts.map((p, i) => (
        <PartEditor key={p.id} n={i + 1} p={p} onChange={(patch, key) => putPart(i, patch, key)} onRemove={() => remove(i)} />
      ))}
      <p className="help">{f(t.clozeMark, { n: q.parts.reduce((s, p) => s + p.weight, 0) })}</p>
    </div>
  );
}

function PartEditor({ n, p, onChange, onRemove }: { n: number; p: Part; onChange: (patch: Partial<Part>, key?: string) => void; onRemove: () => void }) {
  const { t, f } = useI18n();
  const uid = useId();
  const choice = p.kind === 'multichoice' || p.kind === 'multiresponse';
  const weights: number[] = [...MOODLE_FRACTIONS, ...(p.kind === 'multiresponse' ? MOODLE_FRACTIONS.filter((w) => w > 0).map((w) => -w) : [])];
  const putAnswer = (i: number, patch: Partial<Part['answers'][number]>, key?: string) => onChange({ answers: p.answers.map((a, j) => (j === i ? { ...a, ...patch } : a)) }, key);
  return (
    <fieldset className="answer-key cloze-part">
      <legend className="label">{f(t.partN, { n })}</legend>
      <div className="key-row">
        <label className="inline-field">{t.partKind}
          <select value={p.kind} onChange={(e) => onChange({ kind: e.target.value as Part['kind'], display: e.target.value === 'multiresponse' && p.display === 'dropdown' ? 'vertical' : p.display })}>
            <option value="shortanswer">{t.kindShort}</option><option value="numerical">{t.kindNumber}</option>
            <option value="multichoice">{t.kindChoice}</option><option value="multiresponse">{t.kindSeveral}</option>
          </select>
        </label>
        <label className="inline-field">{t.partWeight}
          <input type="number" min={1} max={100} value={p.weight} onChange={(e) => onChange({ weight: Math.max(1, Math.min(100, Math.round(Number(e.target.value) || 1))) }, `pw-${p.id}`)} />
        </label>
        {choice && (
          <label className="inline-field">{t.partDisplay}
            <select value={p.display} onChange={(e) => onChange({ display: e.target.value as Part['display'] })}>
              {p.kind === 'multichoice' && <option value="dropdown">{t.displayDropdown}</option>}
              <option value="vertical">{t.displayVertical}</option><option value="horizontal">{t.displayHorizontal}</option>
            </select>
          </label>
        )}
        {choice && <label className="check"><input type="checkbox" checked={p.shuffle} onChange={(e) => onChange({ shuffle: e.target.checked })} /> {t.partShuffle}</label>}
        {p.kind === 'shortanswer' && <label className="check"><input type="checkbox" checked={p.caseSensitive} onChange={(e) => onChange({ caseSensitive: e.target.checked })} /> {t.caseSensitive}</label>}
        <button type="button" className="icon-btn" aria-label={f(t.removePart, { n })} title={f(t.removePart, { n })} onClick={onRemove}>✕</button>
      </div>
      <ol className="key-list" aria-label={t.partAnswers}>
        {p.answers.map((a, i) => (
          <li key={a.id} className={a.fraction > 0 ? 'right' : ''}>
            <div className="key-row">
              <input className={`key-text ${p.kind === 'numerical' ? 'num' : ''}`} value={a.text} aria-label={`${t.partAnswers} ${i + 1}`}
                onChange={(e) => putAnswer(i, { text: e.target.value }, `pa-${a.id}`)} />
              {p.kind === 'numerical' && (
                <>
                  <span className="pm" aria-hidden="true">±</span>
                  <input className="key-text tol" type="number" min={0} step="any" value={a.tolerance} aria-label={f(t.tolerance, { n: i + 1 })}
                    onChange={(e) => putAnswer(i, { tolerance: Math.max(0, Number(e.target.value) || 0) }, `pt-${a.id}`)} />
                </>
              )}
              <select id={`${uid}-w${i}`} className="weight-select" aria-label={t.weight} value={String(a.fraction)} onChange={(e) => putAnswer(i, { fraction: Number(e.target.value) })}>
                {(weights.some((w) => Math.abs(w - a.fraction) < 1e-6) ? weights : [a.fraction, ...weights]).map((w) => <option key={w} value={String(w)}>{pct(w)}</option>)}
              </select>
              <input className="key-text" value={a.feedback} placeholder={t.answerFeedback} aria-label={t.answerFeedback}
                onChange={(e) => putAnswer(i, { feedback: e.target.value }, `pf-${a.id}`)} />
              <button type="button" className="icon-btn" disabled={p.answers.length <= 1} aria-label={t.remove} onClick={() => onChange({ answers: p.answers.filter((_, j) => j !== i) })}>✕</button>
            </div>
          </li>
        ))}
      </ol>
      <button type="button" className="btn btn-quiet btn-small" onClick={() => onChange({ answers: [...p.answers, { id: newId(), text: '', fraction: 0, feedback: '', tolerance: 0 }] })}>+ {t.addPartAnswer}</button>
    </fieldset>
  );
}
