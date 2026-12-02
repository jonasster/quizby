import { useId, useState } from 'react';
import {
  drawValue, evaluate, fillText, formatNumber, formulaError, MOODLE_FRACTIONS, newId, usedWildcards, variantCount, variantValues, wildcardNames,
  type CalculatedQ, type QuestionContent, type Wildcard,
} from '@quizby/schema';
import { useI18n } from '../i18n';
import { AutoText } from './AutoText';
import { pct } from './types';
import { UnitsFields } from './TypeBodies';

type CALC = Extract<QuestionContent, { qtype: 'calculated' | 'calculatedsimple' }>;
type CMULTI = Extract<QuestionContent, { qtype: 'calculatedmulti' }>;
type Set<T> = (p: Partial<T>, coalesce?: string) => void;

/** How many variants a new question gets, until the teacher says otherwise. */
const DEFAULT_VARIANTS = 10;

/** A formula worked out for a variant, as the answer will be shown; or why it can't be. */
function workOut(formula: string, values: Record<string, string>, fmt: { format: 'decimals' | 'significant'; length: number }): { ok: true; text: string } | { ok: false; text: string } {
  try {
    return { ok: true, text: formatNumber(evaluate(formula, values), fmt) };
  } catch {
    return { ok: false, text: '' };
  }
}

/** Weight menu for formula answers (Moodle's accepted weights, positive only). */
function Weight({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const all: number[] = MOODLE_FRACTIONS.some((w) => Math.abs(w - value) < 1e-6) ? [...MOODLE_FRACTIONS] : [value, ...MOODLE_FRACTIONS];
  return (
    <select className="weight-select" aria-label={label} title={label} value={String(value)} onChange={(e) => onChange(Number(e.target.value))}>
      {all.map((w) => <option key={w} value={String(w)}>{pct(w)}</option>)}
    </select>
  );
}

/** "2 decimals" or "3 significant figures": how Moodle prints a worked-out answer. */
function ShownWith({ value, onChange, idBase }: { value: { format: 'decimals' | 'significant'; length: number }; onChange: (v: { format: 'decimals' | 'significant'; length: number }) => void; idBase: string }) {
  const { t } = useI18n();
  return (
    <span className="calc-format">
      <label className="sr-only" htmlFor={`${idBase}-len`}>{t.shownWith}</label>
      <input id={`${idBase}-len`} className="key-text tol" type="number" min={value.format === 'significant' ? 1 : 0} max={9} value={value.length} title={t.shownWith}
        onChange={(e) => onChange({ ...value, length: Math.min(9, Math.max(0, Math.round(Number(e.target.value) || 0))) })} />
      <select aria-label={t.shownWith} value={value.format} onChange={(e) => {
        const format = e.target.value as 'decimals' | 'significant';
        onChange({ format, length: format === 'significant' ? Math.max(1, value.length) : value.length });
      }}>
        <option value="decimals">{t.decimals}</option>
        <option value="significant">{t.significant}</option>
      </select>
    </span>
  );
}

// ---------- calculated and simple calculated ----------

export function CalculatedBody({ q, set }: { q: CALC; set: Set<CALC> }) {
  const { t, f } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  const rows = q.answers;
  const put = (next: CALC['answers'], coalesce?: string) => set({ answers: next }, coalesce);
  const change = (i: number, p: Partial<CALC['answers'][number]>, coalesce?: string) => put(rows.map((x, j) => (j === i ? { ...x, ...p } : x)), coalesce);
  const first = variantCount(q) ? variantValues(q, 1) : null;

  return (
    <div className="answers">
      <div className="student-line" aria-hidden="true"><span>{t.studentTypes}</span></div>
      <fieldset className="answer-key">
        <legend className="label">{t.formulaAnswers}</legend>
        <p className="help">{t.formulaHelp}</p>
        <ol className="key-list">
          {rows.map((a, i) => {
            const bad = a.formula.trim() && a.formula.trim() !== '*' ? formulaError(a.formula) : null;
            const result = !bad && first && a.formula.trim() && a.formula.trim() !== '*' ? workOut(a.formula, first, a) : null;
            return (
              <li key={a.id} className={a.fraction > 0 ? 'right' : ''}>
                <div className="key-row">
                  <input className="key-text formula" value={a.formula} placeholder="2*({a}+{b})" aria-label={f(t.formulaN, { n: i + 1 })} spellCheck={false}
                    aria-invalid={!!bad} aria-describedby={`calc-res-${a.id}`}
                    onChange={(e) => change(i, { formula: e.target.value }, `cf-${a.id}`)} />
                  <Weight value={a.fraction} label={t.weight} onChange={(v) => change(i, { fraction: v })} />
                  <button type="button" className="icon-btn" aria-expanded={open === a.id} aria-label={t.answerDetailsShort} title={t.answerDetailsShort}
                    onClick={() => setOpen(open === a.id ? null : a.id)}>{a.feedback ? '✎' : '…'}</button>
                  <button type="button" className="icon-btn" disabled={rows.length <= 1} aria-label={t.remove} title={t.remove}
                    onClick={() => put(rows.filter((_, j) => j !== i))}>✕</button>
                </div>
                <p id={`calc-res-${a.id}`} className={`calc-result ${bad || (result && !result.ok) ? 'bad' : ''}`} aria-live="polite">
                  {bad ? t.formulaIsBad : result ? (result.ok ? f(t.formulaGives, { value: result.text }) : f(t.formulaFailsFor, { n: 1 })) : ''}
                </p>
                <div className="key-row calc-margin">
                  <label className="help" htmlFor={`ct-${a.id}`}>{t.errorMargin}</label>
                  <input id={`ct-${a.id}`} className="key-text tol" type="number" min={0} step="any" value={a.tolerance}
                    onChange={(e) => change(i, { tolerance: Math.max(0, Number(e.target.value) || 0) }, `ct-${a.id}`)} />
                  <select aria-label={t.marginKind} value={a.toleranceType} onChange={(e) => change(i, { toleranceType: e.target.value as CALC['answers'][number]['toleranceType'] })}>
                    <option value="relative">{t.tolRelative}</option>
                    <option value="nominal">{t.tolNominal}</option>
                    <option value="geometric">{t.tolGeometric}</option>
                  </select>
                  <span className="help">{t.shownWith}</span>
                  <ShownWith idBase={`cs-${a.id}`} value={a} onChange={(v) => change(i, v)} />
                </div>
                {open === a.id && (
                  <div className="field key-feedback">
                    <label htmlFor={`cfb-${a.id}`}>{t.answerFeedback}</label>
                    <AutoText id={`cfb-${a.id}`} value={a.feedback} onChange={(html) => change(i, { feedback: html }, `cfb-${a.id}`)} />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        <button type="button" className="btn btn-quiet btn-small" onClick={() => put([...rows, { id: newId(), formula: '', fraction: 1, feedback: '', tolerance: 0.01, toleranceType: 'relative', format: 'decimals', length: 2 }])}>
          + {t.addFormula}
        </button>
      </fieldset>
      <UnitsFields q={q} set={set} />
      <Wildcards q={q} set={set as Set<CalculatedQ>} />
    </div>
  );
}

// ---------- calculated multiple choice ----------

export function CalculatedMultiBody({ q, set }: { q: CMULTI; set: Set<CMULTI> }) {
  const { t, f } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  const choices = q.choices;
  const put = (next: CMULTI['choices'], coalesce?: string) => set({ choices: next }, coalesce);
  const change = (i: number, p: Partial<CMULTI['choices'][number]>, coalesce?: string) => put(choices.map((x, j) => (j === i ? { ...x, ...p } : x)), coalesce);
  const first = variantCount(q) ? variantValues(q, 1) : null;
  const toggleRight = (i: number) => {
    if (q.single) put(choices.map((c, j) => ({ ...c, fraction: j === i ? 1 : c.fraction === 1 ? 0 : c.fraction })));
    else change(i, { fraction: choices[i].fraction > 0 ? 0 : 1 });
  };

  return (
    <div className="choices">
      <div className="seg" role="radiogroup" aria-label={t.typeCalculatedmulti}>
        <button type="button" role="radio" aria-checked={q.single} onClick={() => set({ single: true })}>{t.oneRight}</button>
        <button type="button" role="radio" aria-checked={!q.single} onClick={() => set({ single: false })}>{t.severalRight}</button>
      </div>
      <p className="help">{t.calcChoiceHelp}</p>
      <ol className="choice-list">
        {choices.map((c, i) => {
          const right = c.fraction > 0;
          const bad = wildcardFormulas(c.text).some((x) => formulaError(x));
          const shown = first && !bad ? fillText(c.text, first, c) : '';
          return (
            <li key={c.id} className={`choice ${right ? 'right' : ''}`}>
              <div className="choice-row">
                <button type="button" className={`bubble ${q.single ? '' : 'square'}`} aria-pressed={right}
                  aria-label={f(t.markRight, { letter: String(i + 1) })} title={f(t.markRight, { letter: String(i + 1) })} onClick={() => toggleRight(i)}>{i + 1}</button>
                <input className="key-text formula choice-formula" value={c.text} placeholder="{={a}*{b}}" spellCheck={false} aria-label={f(t.choiceN, { n: i + 1 })}
                  aria-invalid={bad} aria-describedby={`cm-res-${c.id}`} onChange={(e) => change(i, { text: e.target.value }, `cm-${c.id}`)} />
                {c.fraction !== 0 && c.fraction !== 1 && <span className="weight-chip">{pct(c.fraction)}</span>}
                <button type="button" className="icon-btn" aria-expanded={open === c.id} aria-label={t.answerDetailsShort} title={t.answerDetailsShort}
                  onClick={() => setOpen(open === c.id ? null : c.id)}>{c.feedback ? '✎' : '…'}</button>
                <button type="button" className="icon-btn" disabled={choices.length <= 2} aria-label={t.remove} title={t.remove}
                  onClick={() => put(choices.filter((_, j) => j !== i))}>✕</button>
              </div>
              <p id={`cm-res-${c.id}`} className={`calc-result ${bad ? 'bad' : ''}`} aria-live="polite">
                {bad ? t.formulaIsBad : shown && shown !== c.text ? f(t.choiceShows, { text: shown }) : ''}
              </p>
              {open === c.id && (
                <div className="choice-details">
                  <div className="field">
                    <label htmlFor={`cmfb-${c.id}`}>{t.answerFeedback}</label>
                    <AutoText id={`cmfb-${c.id}`} value={c.feedback} onChange={(html) => change(i, { feedback: html }, `cmfb-${c.id}`)} />
                  </div>
                  <div className="field">
                    <span className="label">{t.shownWith}</span>
                    <ShownWith idBase={`cms-${c.id}`} value={c} onChange={(v) => change(i, v)} />
                  </div>
                  <div className="field weight-field">
                    <label htmlFor={`cmw-${c.id}`}>{t.weight}</label>
                    <select id={`cmw-${c.id}`} value={String(c.fraction)} onChange={(e) => change(i, { fraction: Number(e.target.value) })}>
                      {[...new Set([c.fraction, ...MOODLE_FRACTIONS, ...MOODLE_FRACTIONS.filter((w) => w > 0).map((w) => -w)])].map((w) => <option key={w} value={String(w)}>{pct(w)}</option>)}
                    </select>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <button type="button" className="btn btn-quiet btn-small add-choice"
        onClick={() => put([...choices, { id: newId(), text: '', fraction: 0, feedback: '', format: 'decimals', length: 2 }])}>+ {t.addAnswer}</button>
      <Wildcards q={q} set={set as Set<CalculatedQ>} />
    </div>
  );
}

const wildcardFormulas = (text: string) => [...text.matchAll(/\{=([^{}]*(?:\{[A-Za-z][A-Za-z0-9\-_\s]*\}[^{}]*)*)\}/g)].map((m) => m[1]);

// ---------- wildcards and their values ----------

/**
 * The wildcards and the values each variant gets, as a table: one row per variant, one column per wildcard, and the
 * right answers worked out for that row. Wildcards the formulas use but that don't exist yet can be added in one click.
 */
function Wildcards({ q, set }: { q: CalculatedQ; set: Set<CalculatedQ> }) {
  const { t, f } = useI18n();
  const uid = useId();
  const count = variantCount(q);
  const shownCount = q.wildcards.length ? count : 0;
  const needed = [...new Set([...usedWildcards(q), ...wildcardNames(q.text)])];
  const missing = needed.filter((n) => !q.wildcards.some((w) => w.name === n));
  const answersUse = new Set(usedWildcards(q));
  const putW = (wildcards: Wildcard[], coalesce?: string) => set({ wildcards }, coalesce);
  const draw = (w: Wildcard, n: number) => Array.from({ length: n }, () => drawValue(w));
  const add = (name: string) => {
    const w: Wildcard = { id: newId(), name, min: 1, max: 10, decimals: 1, distribution: 'uniform', values: [] };
    w.values = draw(w, count || DEFAULT_VARIANTS);
    putW([...q.wildcards, w]);
  };
  const setCount = (n: number) => {
    const next = Math.min(100, Math.max(1, Math.round(n) || 1));
    putW(q.wildcards.map((w) => ({ ...w, values: w.values.length >= next ? w.values.slice(0, next) : [...w.values, ...draw(w, next - w.values.length)] })), 'calc-count');
  };
  const redraw = () => putW(q.wildcards.map((w) => ({ ...w, values: draw(w, count || DEFAULT_VARIANTS) })));
  const changeW = (i: number, p: Partial<Wildcard>, coalesce?: string) => putW(q.wildcards.map((w, j) => (j === i ? { ...w, ...p } : w)), coalesce);
  const setValue = (wi: number, v: number, value: string) =>
    changeW(wi, { values: q.wildcards[wi].values.map((x, j) => (j === v ? value : x)) }, `cv-${q.wildcards[wi].id}-${v}`);

  /** the right answers for one variant, worked out and printed as students will see them */
  const rightFor = (n: number): string[] => {
    const values = variantValues(q, n);
    if (q.qtype === 'calculatedmulti') return q.choices.filter((c) => c.fraction > 0).map((c) => fillText(c.text, values, c));
    return q.answers.filter((a) => a.fraction >= 0.9999999 && a.formula.trim() && a.formula.trim() !== '*').map((a) => {
      const r = workOut(a.formula, values, a);
      return r.ok ? r.text : '⚠';
    });
  };

  return (
    <fieldset className="answer-key calc-wild">
      <legend className="label">{t.wildcards}</legend>
      <p className="help">{t.wildcardsHelp}</p>
      {missing.length > 0 && (
        <p className="calc-missing">
          {missing.map((n) => <button key={n} type="button" className="btn btn-small" onClick={() => add(n)}>+ {f(t.addWildcard, { name: `{${n}}` })}</button>)}
        </p>
      )}
      {!q.wildcards.length && !missing.length && <p className="help">{t.noWildcardsYet}</p>}
      {q.wildcards.length > 0 && (
        <>
          <div className="calc-ranges">
            {q.wildcards.map((w, i) => (
              <div key={w.id} className="calc-range" role="group" aria-label={`{${w.name}}`}>
                <code className="calc-name">{`{${w.name}}`}</code>
                <label>{t.wildcardFrom} <input className="key-text tol" type="number" step="any" value={w.min} onChange={(e) => changeW(i, { min: Number(e.target.value) || 0 }, `cmin-${w.id}`)} /></label>
                <label>{t.wildcardTo} <input className="key-text tol" type="number" step="any" value={w.max} onChange={(e) => changeW(i, { max: Number(e.target.value) || 0 }, `cmax-${w.id}`)} /></label>
                <label>{t.wildcardDecimals} <input className="key-text tol" type="number" min={0} max={10} value={w.decimals}
                  onChange={(e) => changeW(i, { decimals: Math.min(10, Math.max(0, Math.round(Number(e.target.value) || 0))) }, `cdec-${w.id}`)} /></label>
                <label>{t.distribution} <select value={w.distribution} onChange={(e) => changeW(i, { distribution: e.target.value as Wildcard['distribution'] })}>
                  <option value="uniform">{t.distUniform}</option><option value="loguniform">{t.distLog}</option></select></label>
                {!answersUse.has(w.name) && <span className="help">{t.unusedWildcard}</span>}
                <button type="button" className="icon-btn" aria-label={f(t.removeWildcard, { name: `{${w.name}}` })} title={f(t.removeWildcard, { name: `{${w.name}}` })}
                  onClick={() => putW(q.wildcards.filter((_, j) => j !== i))}>✕</button>
              </div>
            ))}
          </div>
          <div className="key-foot">
            <label htmlFor={`${uid}-n`}>{t.variants}</label>
            <input id={`${uid}-n`} className="key-text tol" type="number" min={1} max={100} value={shownCount} onChange={(e) => setCount(Number(e.target.value))} />
            <button type="button" className="btn btn-quiet btn-small" onClick={redraw}>{t.drawValues}</button>
          </div>
          <div className="calc-table-wrap">
            <table className="calc-table">
              <thead>
                <tr>
                  <th scope="col">{t.variantShort}</th>
                  {q.wildcards.map((w) => <th key={w.id} scope="col"><code>{`{${w.name}}`}</code></th>)}
                  <th scope="col">{t.rightAnswerCol}</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: shownCount }, (_, v) => {
                  const right = rightFor(v + 1);
                  return (
                    <tr key={v}>
                      <th scope="row">{v + 1}</th>
                      {q.wildcards.map((w, wi) => (
                        <td key={w.id}>
                          <input className="calc-cell" inputMode="decimal" value={w.values[v] ?? ''} aria-label={f(t.valueOf, { name: `{${w.name}}`, n: v + 1 })}
                            aria-invalid={!/^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(w.values[v] ?? '')}
                            onChange={(e) => setValue(wi, v, e.target.value)} />
                        </td>
                      ))}
                      <td className={right.includes('⚠') ? 'bad' : ''}>{right.join(' · ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </fieldset>
  );
}
