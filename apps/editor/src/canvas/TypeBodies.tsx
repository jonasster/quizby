import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { MOODLE_FRACTIONS, MOODLE_PENALTIES, newId, type QuestionContent } from '@quizby/schema';
import { api, type Pool } from '../api';
import { useI18n } from '../i18n';
import { AutoText } from './AutoText';
import { pct } from './types';

type SA = Extract<QuestionContent, { qtype: 'shortanswer' }>;
type NUM = Extract<QuestionContent, { qtype: 'numerical' }>;
type MATCH = Extract<QuestionContent, { qtype: 'match' }>;
type ESSAY = Extract<QuestionContent, { qtype: 'essay' }>;
type Set<T> = (p: Partial<T>, coalesce?: string) => void;

/** Focus the row at an index after the list changes (adding or removing a row by keyboard). */
function useRowFocus(length: number) {
  const refs = useRef<(HTMLElement | null)[]>([]);
  const [focus, setFocus] = useState<number | null>(null);
  useEffect(() => {
    if (focus !== null) { refs.current[focus]?.focus(); setFocus(null); }
  }, [focus, length]);
  return { refs, setFocus };
}

/** Enter adds a row below; Backspace in an empty first field removes the row. */
const rowKeys = (i: number, count: number, add: (at: number) => void, remove: (i: number) => void, min = 1) =>
  (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); add(i + 1); }
    else if (e.key === 'Backspace' && !e.currentTarget.value && count > min) { e.preventDefault(); remove(i); }
  };

const positiveWeights = (current: number) => {
  const all: number[] = [...MOODLE_FRACTIONS];
  return all.some((w) => Math.abs(w - current) < 1e-6) ? all.map((w) => (Math.abs(w - current) < 1e-6 ? current : w)) : [current, ...all];
};

function WeightSelect({ id, value, onChange, label }: { id: string; value: number; onChange: (v: number) => void; label: string }) {
  return (
    <select id={id} className="weight-select" aria-label={label} title={label} value={String(value)} onChange={(e) => onChange(Number(e.target.value))}>
      {positiveWeights(value).map((w) => <option key={w} value={String(w)}>{pct(w)}</option>)}
    </select>
  );
}

/** What the student sees: an empty answer line. */
function AnswerLine({ label, wide }: { label: string; wide?: boolean }) {
  return <div className={`student-line ${wide ? 'wide' : ''}`} aria-hidden="true"><span>{label}</span></div>;
}

// ---------- short answer ----------

export function ShortAnswerBody({ q, set }: { q: SA; set: Set<SA> }) {
  const { t, f } = useI18n();
  const { refs, setFocus } = useRowFocus(q.answers.length);
  const [open, setOpen] = useState<string | null>(null);
  const rows = q.answers;
  const put = (next: SA['answers'], coalesce?: string) => set({ answers: next }, coalesce);
  const add = (at: number) => {
    const next = rows.slice();
    next.splice(at, 0, { id: newId(), text: '', fraction: 1, feedback: '' });
    put(next);
    setFocus(at);
  };
  const remove = (i: number) => { if (rows.length > 1) { put(rows.filter((_, j) => j !== i)); setFocus(Math.max(0, i - 1)); } };

  return (
    <div className="answers">
      <AnswerLine label={t.studentTypes} />
      <fieldset className="answer-key">
        <legend className="label">{t.acceptedAnswers}</legend>
        <p className="help">{t.acceptedHelp}</p>
        <ol className="key-list">
          {rows.map((a, i) => (
            <li key={a.id} className={a.fraction > 0 ? 'right' : ''}>
              <div className="key-row">
                <input ref={(el) => { refs.current[i] = el; }} className="key-text" value={a.text} placeholder={f(t.acceptedN, { n: i + 1 })}
                  aria-label={f(t.acceptedN, { n: i + 1 })}
                  onChange={(e) => put(rows.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)), `sa-${a.id}`)}
                  onKeyDown={rowKeys(i, rows.length, add, remove)} />
                <WeightSelect id={`saw-${a.id}`} value={a.fraction} label={t.weight} onChange={(v) => put(rows.map((x, j) => (j === i ? { ...x, fraction: v } : x)))} />
                <button type="button" className="icon-btn" aria-expanded={open === a.id} aria-label={t.answerFeedback} title={t.answerFeedback}
                  onClick={() => setOpen(open === a.id ? null : a.id)}>{a.feedback ? '✎' : '…'}</button>
                <button type="button" className="icon-btn" disabled={rows.length <= 1} aria-label={t.remove} title={t.remove} onClick={() => remove(i)}>✕</button>
              </div>
              {open === a.id && (
                <div className="field key-feedback">
                  <label htmlFor={`safb-${a.id}`}>{t.answerFeedback}</label>
                  <AutoText id={`safb-${a.id}`} value={a.feedback} onChange={(html) => put(rows.map((x, j) => (j === i ? { ...x, feedback: html } : x)), `safb-${a.id}`)} />
                </div>
              )}
            </li>
          ))}
        </ol>
        <div className="key-foot">
          <button type="button" className="btn btn-quiet btn-small" onClick={() => add(rows.length)}>+ {t.addAccepted}</button>
          <label className="check"><input type="checkbox" checked={q.caseSensitive} onChange={(e) => set({ caseSensitive: e.target.checked })} /> {t.caseSensitive}</label>
        </div>
      </fieldset>
    </div>
  );
}

// ---------- numerical ----------

export function NumericalBody({ q, set }: { q: NUM; set: Set<NUM> }) {
  const { t, f } = useI18n();
  const { refs, setFocus } = useRowFocus(q.answers.length);
  const [open, setOpen] = useState<string | null>(null);
  const rows = q.answers;
  const put = (next: NUM['answers'], coalesce?: string) => set({ answers: next }, coalesce);
  const add = (at: number) => {
    const next = rows.slice();
    next.splice(at, 0, { id: newId(), value: '', tolerance: 0, fraction: 1, feedback: '' });
    put(next);
    setFocus(at);
  };
  const remove = (i: number) => { if (rows.length > 1) { put(rows.filter((_, j) => j !== i)); setFocus(Math.max(0, i - 1)); } };
  const base = q.unitMode !== 'none' ? q.units[0]?.name.trim() : '';

  return (
    <div className="answers">
      <AnswerLine label={t.studentTypes} />
      <fieldset className="answer-key">
        <legend className="label">{t.numberAnswers}</legend>
        <p className="help">{t.numberHelp}</p>
        <ol className="key-list">
          {rows.map((a, i) => (
            <li key={a.id} className={a.fraction > 0 ? 'right' : ''}>
              <div className="key-row">
                <input ref={(el) => { refs.current[i] = el; }} className="key-text num" inputMode="decimal" value={a.value}
                  placeholder="9.81" aria-label={f(t.numberN, { n: i + 1 })}
                  onChange={(e) => put(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)), `nv-${a.id}`)}
                  onKeyDown={rowKeys(i, rows.length, add, remove)} />
                <span className="pm" aria-hidden="true">±</span>
                <input className="key-text tol" type="number" min={0} step="any" value={a.tolerance} aria-label={f(t.tolerance, { n: i + 1 })} title={f(t.tolerance, { n: i + 1 })}
                  onChange={(e) => put(rows.map((x, j) => (j === i ? { ...x, tolerance: Math.max(0, Number(e.target.value) || 0) } : x)), `nt-${a.id}`)} />
                {base && <span className="unit-chip">{base}</span>}
                <WeightSelect id={`nw-${a.id}`} value={a.fraction} label={t.weight} onChange={(v) => put(rows.map((x, j) => (j === i ? { ...x, fraction: v } : x)))} />
                <button type="button" className="icon-btn" aria-expanded={open === a.id} aria-label={t.answerFeedback} title={t.answerFeedback}
                  onClick={() => setOpen(open === a.id ? null : a.id)}>{a.feedback ? '✎' : '…'}</button>
                <button type="button" className="icon-btn" disabled={rows.length <= 1} aria-label={t.remove} title={t.remove} onClick={() => remove(i)}>✕</button>
              </div>
              {open === a.id && (
                <div className="field key-feedback">
                  <label htmlFor={`nfb-${a.id}`}>{t.answerFeedback}</label>
                  <AutoText id={`nfb-${a.id}`} value={a.feedback} onChange={(html) => put(rows.map((x, j) => (j === i ? { ...x, feedback: html } : x)), `nfb-${a.id}`)} />
                </div>
              )}
            </li>
          ))}
        </ol>
        <button type="button" className="btn btn-quiet btn-small" onClick={() => add(rows.length)}>+ {t.addNumber}</button>
      </fieldset>

      <UnitsFields q={q} set={set} />
    </div>
  );
}

/** The fields numerical and the calculated types share: Moodle's unit settings. */
type UnitsQ = Pick<NUM, 'unitMode' | 'units' | 'unitPenalty' | 'unitDisplay' | 'unitsLeft'>;
export function UnitsFields({ q, set }: { q: UnitsQ; set: (p: Partial<UnitsQ>, coalesce?: string) => void }) {
  const { t, f } = useI18n();
  const uid = useId();
  const setUnits = (units: NUM['units']) => set({ units });
  const setMode = (unitMode: NUM['unitMode']) => {
    if (unitMode !== 'none' && !q.units.length) set({ unitMode, units: [{ id: newId(), name: '', multiplier: 1 }] });
    else set({ unitMode });
  };
  return (
        <fieldset className="answer-key">
          <legend className="label">{t.units}</legend>
          <div className="seg" role="radiogroup" aria-label={t.units}>
            {(['none', 'optional', 'required'] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={q.unitMode === m} onClick={() => setMode(m)}>
                {m === 'none' ? t.unitNone : m === 'optional' ? t.unitOptional : t.unitRequired}
              </button>
            ))}
          </div>
          {q.unitMode !== 'none' && (
            <>
              <p className="help">{t.unitHelp}</p>
              <ol className="key-list">
                {q.units.map((u, i) => (
                  <li key={u.id}>
                    <div className="key-row">
                      <input className="key-text" value={u.name} placeholder={i === 0 ? 'm/s²' : 'cm/s²'} aria-label={`${t.unitName} ${i + 1}`}
                        onChange={(e) => setUnits(q.units.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                      <span className="pm" aria-hidden="true">×</span>
                      <input className="key-text tol" type="number" min={0} step="any" value={u.multiplier} disabled={i === 0}
                        aria-label={`${t.unitMultiplier} ${i + 1}`} title={t.unitMultiplier}
                        onChange={(e) => { const v = Number(e.target.value); if (v > 0) setUnits(q.units.map((x, j) => (j === i ? { ...x, multiplier: v } : x))); }} />
                      <button type="button" className="icon-btn" disabled={q.units.length <= 1} aria-label={f(t.removeUnit, { name: u.name || i + 1 })}
                        onClick={() => setUnits(q.units.filter((_, j) => j !== i))}>✕</button>
                    </div>
                  </li>
                ))}
              </ol>
              <button type="button" className="btn btn-quiet btn-small" onClick={() => setUnits([...q.units, { id: newId(), name: '', multiplier: 1 }])}>+ {t.addUnit}</button>
              {q.unitMode === 'required' && (
                <div className="more-grid">
                  <div className="field">
                    <label htmlFor={`up-${uid}`}>{t.unitPenalty}</label>
                    <select id={`up-${uid}`} value={String(q.unitPenalty)} onChange={(e) => set({ unitPenalty: Number(e.target.value) })}>
                      {[...new Set([q.unitPenalty, ...MOODLE_PENALTIES])].map((p) => <option key={p} value={String(p)}>{pct(p)}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor={`ud-${uid}`}>{t.unitDisplay}</label>
                    <select id={`ud-${uid}`} value={q.unitDisplay} onChange={(e) => set({ unitDisplay: e.target.value as NUM['unitDisplay'] })}>
                      <option value="input">{t.unitInput}</option><option value="radio">{t.unitRadio}</option><option value="select">{t.unitSelect}</option>
                    </select>
                  </div>
                </div>
              )}
              <label className="check"><input type="checkbox" checked={q.unitsLeft} onChange={(e) => set({ unitsLeft: e.target.checked })} /> {t.unitsLeft}</label>
            </>
          )}
        </fieldset>
  );
}

// ---------- matching ----------

export function MatchBody({ q, set }: { q: MATCH; set: Set<MATCH> }) {
  const { t, f } = useI18n();
  const pairs = q.pairs.filter((p) => !isExtra(p));
  const extras = q.pairs.filter(isExtra);
  const left = useRowFocus(pairs.length);
  const extraFocus = useRowFocus(extras.length);
  // pairs first, then the extra wrong answers, as Moodle lists them
  const put = (nextPairs: MATCH['pairs'], nextExtras: MATCH['pairs'], coalesce?: string) => set({ pairs: [...nextPairs, ...nextExtras] }, coalesce);
  const addPair = (at: number) => {
    const next = pairs.slice();
    next.splice(at, 0, { id: newId(), text: '', answer: '', extra: false });
    put(next, extras);
    left.setFocus(at);
  };
  const removePair = (i: number) => { if (pairs.length > 1) { put(pairs.filter((_, j) => j !== i), extras); left.setFocus(Math.max(0, i - 1)); } };
  const addExtra = (at: number) => {
    const next = extras.slice();
    next.splice(at, 0, { id: newId(), text: '', answer: '', extra: true });
    put(pairs, next);
    extraFocus.setFocus(at);
  };
  const removeExtra = (i: number) => { put(pairs, extras.filter((_, j) => j !== i)); extraFocus.setFocus(Math.max(0, i - 1)); };
  const options = [...new Set(q.pairs.map((p) => p.answer.trim()).filter(Boolean))];

  return (
    <div className="answers">
      <ol className="pair-list" aria-label={t.pairsHeading}>
        {pairs.map((p, i) => (
          <li key={p.id} className="pair-row">
            <AutoText ref={(el) => { left.refs.current[i] = el; }} single className="pair-left" value={p.text} placeholder={f(t.pairLeft, { n: i + 1 })}
              aria-label={f(t.pairLeft, { n: i + 1 })}
              onChange={(html) => put(pairs.map((x, j) => (j === i ? { ...x, text: html } : x)), extras, `pl-${p.id}`)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); (e.currentTarget.closest('li')?.querySelector('.pair-right') as HTMLElement | null)?.focus(); } }} />
            <span className="pair-arrow" aria-hidden="true">→</span>
            <div className="pair-answer">
              <input className="pair-right" value={p.answer} placeholder={f(t.pairRight, { n: i + 1 })} aria-label={f(t.pairRight, { n: i + 1 })}
                onChange={(e) => put(pairs.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)), extras, `pr-${p.id}`)}
                onKeyDown={rowKeys(i, pairs.length, addPair, removePair)} />
              <span className="student-select" aria-hidden="true">{t.choosePlaceholder} ▾</span>
            </div>
            <button type="button" className="icon-btn" disabled={pairs.length <= 1} aria-label={f(t.removePair, { n: i + 1 })} title={f(t.removePair, { n: i + 1 })}
              onClick={() => removePair(i)}>✕</button>
          </li>
        ))}
      </ol>
      <button type="button" className="btn btn-quiet btn-small add-choice" onClick={() => addPair(pairs.length)}>+ {t.addPair}</button>

      <fieldset className="answer-key">
        <legend className="label">{t.extraAnswers}</legend>
        <p className="help">{t.extraHelp}</p>
        {extras.length > 0 && (
          <ol className="key-list">
            {extras.map((p, i) => (
              <li key={p.id}>
                <div className="key-row">
                  <input ref={(el) => { extraFocus.refs.current[i] = el; }} className="key-text" value={p.answer} placeholder={f(t.extraN, { n: i + 1 })}
                    aria-label={f(t.extraN, { n: i + 1 })}
                    onChange={(e) => put(pairs, extras.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)), `ex-${p.id}`)}
                    onKeyDown={rowKeys(i, extras.length, addExtra, removeExtra, 0)} />
                  <button type="button" className="icon-btn" aria-label={t.remove} title={t.remove} onClick={() => removeExtra(i)}>✕</button>
                </div>
              </li>
            ))}
          </ol>
        )}
        <button type="button" className="btn btn-quiet btn-small" onClick={() => addExtra(extras.length)}>+ {t.addExtra}</button>
      </fieldset>
      {options.length > 0 && <p className="help" aria-hidden="true">{options.join(' · ')}</p>}
    </div>
  );
}

const isExtra = (p: MATCH['pairs'][number]) => p.extra;

// ---------- essay ----------

export function EssayBody({ q, set }: { q: ESSAY; set: Set<ESSAY> }) {
  const { t } = useI18n();
  const uid = useId();
  const boxStyle = { minHeight: `${Math.min(q.lines, 16) * 1.5}em` };
  return (
    <div className="answers">
      {q.responseFormat !== 'noinline' && (
        <div className={`student-box ${q.responseFormat === 'monospaced' ? 'mono' : ''}`} style={boxStyle} aria-hidden="true">
          <span>{q.template ? q.template.replace(/<[^>]*>/g, '') : t.essayAnswer}</span>
        </div>
      )}
      <p className="help">{t.essayGraded}</p>
      <div className="more-grid">
        <div className="field">
          <label htmlFor={`ef-${uid}`}>{t.responseFormat}</label>
          <select id={`ef-${uid}`} value={q.responseFormat} onChange={(e) => set({ responseFormat: e.target.value as ESSAY['responseFormat'] })}>
            <option value="editor">{t.fmtEditor}</option><option value="editorfilepicker">{t.fmtEditorFiles}</option>
            <option value="plain">{t.fmtPlain}</option><option value="monospaced">{t.fmtMono}</option><option value="noinline">{t.fmtNone}</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor={`el-${uid}`}>{t.boxLines}</label>
          <select id={`el-${uid}`} value={q.lines} onChange={(e) => set({ lines: Number(e.target.value) })}>
            {[5, 10, 15, 20, 25, 30, 35, 40].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`emin-${uid}`}>{t.minWords}</label>
          <input id={`emin-${uid}`} type="number" min={0} placeholder={t.noLimit} value={q.minWords ?? ''}
            onChange={(e) => set({ minWords: e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value))) }, 'minWords')} />
        </div>
        <div className="field">
          <label htmlFor={`emax-${uid}`}>{t.maxWords}</label>
          <input id={`emax-${uid}`} type="number" min={0} placeholder={t.noLimit} value={q.maxWords ?? ''}
            onChange={(e) => set({ maxWords: e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value))) }, 'maxWords')} />
        </div>
        <div className="field">
          <label htmlFor={`ea-${uid}`}>{t.attachments}</label>
          <select id={`ea-${uid}`} value={q.attachments}
            onChange={(e) => { const a = Number(e.target.value); set({ attachments: a, attachmentsRequired: a === 0 ? 0 : Math.min(q.attachmentsRequired, a === -1 ? 3 : a) }); }}>
            <option value={0}>{t.attachNone}</option><option value={1}>1</option><option value={2}>2</option><option value={3}>3</option><option value={-1}>{t.attachUnlimited}</option>
          </select>
        </div>
        {q.attachments !== 0 && (
          <div className="field">
            <label htmlFor={`ear-${uid}`}>{t.attachmentsRequired}</label>
            <select id={`ear-${uid}`} value={q.attachmentsRequired} onChange={(e) => set({ attachmentsRequired: Number(e.target.value) })}>
              {[0, 1, 2, 3].filter((n) => q.attachments === -1 || n <= q.attachments).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        )}
        <label className="check span2"><input type="checkbox" checked={q.responseRequired} onChange={(e) => set({ responseRequired: e.target.checked })} /> {t.responseRequired}</label>
        <div className="field span2">
          <label htmlFor={`et-${uid}`}>{t.template}</label>
          <AutoText id={`et-${uid}`} value={q.template} onChange={(html) => set({ template: html }, 'template')} />
        </div>
        <div className="field span2">
          <label htmlFor={`eg-${uid}`}>{t.graderInfo}</label>
          <AutoText id={`eg-${uid}`} value={q.graderInfo} onChange={(html) => set({ graderInfo: html }, 'graderInfo')} aria-describedby={`egh-${uid}`} />
        </div>
        <p id={`egh-${uid}`} className="help span2">{t.graderInfoHelp}</p>
      </div>
    </div>
  );
}

// ---------- random short-answer matching ----------

type RSM = Extract<QuestionContent, { qtype: 'randomsamatch' }>;

/** Which short-answer questions Moodle will pick from: this question's own category. */
export function RandomMatchBody({ q, set, categoryId }: { q: RSM; set: Set<RSM>; categoryId: string }) {
  const { t, f } = useI18n();
  const [pool, setPool] = useState<Pool | null>(null);
  useEffect(() => {
    let live = true;
    api.pool(categoryId, q.includeSubcategories, [], { qtype: 'shortanswer' }).then((p) => live && setPool(p)).catch(() => {});
    return () => { live = false; };
  }, [categoryId, q.includeSubcategories]);
  const uid = useId();
  return (
    <div className="answers">
      <p className="help">{t.rsmInfo}</p>
      <div className="more-grid">
        <div className="field">
          <label htmlFor={`rc-${uid}`}>{t.rsmChoose}</label>
          <select id={`rc-${uid}`} value={q.choose} onChange={(e) => set({ choose: Number(e.target.value) })}>
            {Array.from({ length: 9 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <label className="check"><input type="checkbox" checked={q.includeSubcategories} onChange={(e) => set({ includeSubcategories: e.target.checked })} /> {t.includeSub}</label>
      </div>
      {pool && (
        <>
          <p>{f(t.rsmAvailable, { category: pool.category.name, n: pool.ready })}</p>
          {pool.names.length > 0 && <p className="help">{f(t.rsmPreview, { choose: q.choose })}: {pool.names.join(' · ')}</p>}
          {pool.ready < q.choose && <ul className="qproblems"><li>{f(t.rsmTooFew, { choose: q.choose, category: pool.category.name, n: pool.ready })}</li></ul>}
        </>
      )}
    </div>
  );
}
