import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { htmlToText, isInfoOnly, MOODLE_FRACTIONS, MOODLE_PENALTIES, nameFromText, newId, questionProblems, splitRightAnswers, textToHtml, type QuestionContent } from '@quizby/schema';
import type { QuestionDraft } from '../api';
import { useI18n } from '../i18n';
import { AutoText } from './AutoText';
import { EssayBody, MatchBody, NumericalBody, RandomMatchBody, ShortAnswerBody } from './TypeBodies';
import { ClozeBody, GapBody, OrderingBody } from './TextBodies';
import { DdImageBody, MarkerBody } from './ImageBodies';
import { CalculatedBody, CalculatedMultiBody } from './CalcBodies';
import { isAuthored, pct, TYPE_META } from './types';

type MC = Extract<QuestionContent, { qtype: 'multichoice' }>;
type TF = Extract<QuestionContent, { qtype: 'truefalse' }>;
export type CardAction = 'up' | 'down' | 'duplicate' | 'remove' | 'addAfter';

const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'];
/** The label Moodle puts in front of answer i for a numbering style. */
export function answerLabel(numbering: MC['numbering'], i: number) {
  switch (numbering) {
    case 'abc': return String.fromCharCode(97 + i);
    case 'ABCD': return String.fromCharCode(65 + i);
    case '123': return String(i + 1);
    case 'iii': return ROMAN[i] ?? String(i + 1);
    case 'IIII': return (ROMAN[i] ?? String(i + 1)).toUpperCase();
    default: return String.fromCharCode(65 + i);
  }
}


interface Props {
  /** position in the quiz, 1-based (used for ids) */
  number: number;
  /** what students see: the question number, or i for information */
  label: string;
  draft: QuestionDraft;
  maxMark: number | null;
  /** coalesce: changes to the same field in a row are one undo step */
  onChange: (draft: QuestionDraft, coalesce?: string) => void;
  onMaxMark: (mark: number | null) => void;
  onAction: (a: CardAction) => void;
  autoFocus?: boolean;
  first: boolean;
  last: boolean;
  /** false in the bank, where moving and removing from a quiz don't apply */
  actions?: boolean;
  /** a fixed older version: shown, not edited */
  readOnly?: boolean;
  /** a line above the question (version, which bank it is from) */
  note?: ReactNode;
}

export function QuestionCard({ number, label, draft, maxMark, onChange, onMaxMark, onAction, autoFocus, first, last, actions = true, readOnly = false, note }: Props) {
  const { t, f } = useI18n();
  const q = draft.content;
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => { if (autoFocus) textRef.current?.focus(); }, [autoFocus]);

  const info = isInfoOnly(q);
  const meta = isAuthored(q.qtype) ? TYPE_META[q.qtype] : null;
  const fallbackName = info ? t.infoLabel : f(t.questionN, { n: label });
  /** Change the content; the name follows the text until the teacher names the question. */
  const set = (patch: Partial<QuestionContent>, coalesce?: string) => {
    const next = { ...q, ...patch } as QuestionContent;
    // A question without text yet always takes its name from what is typed; after that, only while the name
    // is still the one Quizby made (a name the teacher typed in More options stays).
    const auto = !htmlToText(q.text) || q.name === nameFromText(q.text, fallbackName);
    if ('text' in patch && auto) next.name = nameFromText(next.text, fallbackName);
    onChange({ ...draft, content: next }, coalesce);
  };

  const problems = questionProblems(q);
  const kind = meta ? t[meta.label] : q.qtype;
  // in the bank a question has no number: just its type
  const heading = info || !label ? kind : `${f(t.questionN, { n: label })} · ${kind}`;

  // Ctrl+Enter anywhere in the card adds the next question of this type.
  const onCardKey = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); onAction('addAfter'); }
  };

  return (
    <article className="qcard" data-ink={meta?.ink ?? 'info'} id={`q-${number}`} aria-labelledby={`qh-${number}`} onKeyDown={onCardKey}>
      <header className="qcard-head">
        <span className="qnum" aria-hidden="true">{label || meta?.key}</span>
        <h3 id={`qh-${number}`} className="label qkind">{heading}</h3>
        {!info && (
          <label className="qmark">
            <span className="label">{t.points}</span>
            <input type="number" min={0} step="any" value={maxMark ?? q.defaultMark} disabled={q.qtype === 'multianswer'} title={q.qtype === 'multianswer' ? t.clozeMark.replace('{n}', String(q.defaultMark)) : undefined}
              onChange={(e) => {
                const v = e.target.value === '' ? null : Math.max(0, Number(e.target.value));
                if (v === null || Number.isNaN(v)) return;
                // the mark lives on the question (its default mark) so the bank and every quiz agree
                set({ defaultMark: v }, 'mark');
                if (maxMark !== null) onMaxMark(null);
              }} />
          </label>
        )}
        {actions && <div className="qactions" role="group" aria-label={f(t.questionActions, { n: label })}>
          <button type="button" className="icon-btn" onClick={() => onAction('up')} disabled={first} title={`${t.moveUp} (Alt+↑)`} aria-label={t.moveUp}>↑</button>
          <button type="button" className="icon-btn" onClick={() => onAction('down')} disabled={last} title={`${t.moveDown} (Alt+↓)`} aria-label={t.moveDown}>↓</button>
          <button type="button" className="icon-btn" onClick={() => onAction('duplicate')} title={t.duplicate} aria-label={t.duplicate}>⧉</button>
          <button type="button" className="icon-btn" onClick={() => onAction('remove')} title={t.removeQuestion} aria-label={t.removeQuestion}>✕</button>
        </div>}
      </header>

      {note && <div className="qnote">{note}</div>}
      <fieldset className="qbody" disabled={readOnly}>
      <AutoText ref={textRef} className="qtext" value={q.text} onChange={(html) => set({ text: html }, 'text')}
        placeholder={t.questionPlaceholder} aria-label={f(t.questionText, { n: label })} />
      <FormatBar target={textRef} onText={(text) => set({ text: textToHtml(text) }, 'text')} />

      {q.qtype === 'multichoice' && <MultiChoiceBody q={q} set={set} />}
      {q.qtype === 'truefalse' && <TrueFalseBody q={q} set={set} />}
      {q.qtype === 'shortanswer' && <ShortAnswerBody q={q} set={set} />}
      {q.qtype === 'numerical' && <NumericalBody q={q} set={set} />}
      {q.qtype === 'match' && <MatchBody q={q} set={set} />}
      {q.qtype === 'essay' && <EssayBody q={q} set={set} />}
      {q.qtype === 'randomsamatch' && <RandomMatchBody q={q} set={set} categoryId={draft.categoryId} />}
      {(q.qtype === 'gapselect' || q.qtype === 'ddwtos') && <GapBody q={q} set={set} textRef={textRef} />}
      {q.qtype === 'ordering' && <OrderingBody q={q} set={set} />}
      {q.qtype === 'multianswer' && <ClozeBody q={q} set={set} textRef={textRef} />}
      {q.qtype === 'ddimageortext' && <DdImageBody q={q} set={set} categoryId={draft.categoryId} />}
      {q.qtype === 'ddmarker' && <MarkerBody q={q} set={set} categoryId={draft.categoryId} />}
      {(q.qtype === 'calculated' || q.qtype === 'calculatedsimple') && <CalculatedBody q={q} set={set} />}
      {q.qtype === 'calculatedmulti' && <CalculatedMultiBody q={q} set={set} />}
      {info && <p className="help">{t.infoOnly}</p>}

      {problems.length > 0 && (
        <ul className="qproblems" aria-label={t.fixFirst}>
          {problems.map((p) => <li key={p}>{t[`problem_${p}` as const]}</li>)}
        </ul>
      )}

      </fieldset>
      <details className="qmore" open={more} onToggle={(e) => setMore((e.target as HTMLDetailsElement).open)}>
        <summary>{t.moreOptions}</summary>
        {more && <fieldset className="qbody" disabled={readOnly}><MoreOptions draft={draft} onChange={onChange} set={set} fallbackName={fallbackName} /></fieldset>}
      </details>
    </article>
  );
}

/**
 * Equations and code in the question text. An equation is LaTeX between \( and \), which Moodle's MathJax filter draws
 * (the preview draws it too); code is `code` in a line, or a ``` block for several lines.
 */
function FormatBar({ target, onText }: { target: React.RefObject<HTMLTextAreaElement>; onText: (text: string) => void }) {
  const { t } = useI18n();
  const wrap = (kind: 'equation' | 'code') => {
    const el = target.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e, value } = el;
    const sel = value.slice(s, e);
    const block = kind === 'code' && sel.includes('\n');
    const [before, after] = kind === 'equation' ? ['\\( ', ' \\)'] : block ? ['\n```\n', '\n```\n'] : ['`', '`'];
    // typed into the field as if by the teacher, so the field's own change handler runs and undo (Ctrl+Z) works
    el.focus();
    el.setSelectionRange(s, e);
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    const typed = document.execCommand('insertText', false, before + sel + after);
    if (!typed) onText(value.slice(0, s) + before + sel + after + value.slice(e));
    // the cursor (or the selection) between the marks
    el.setSelectionRange(s + before.length, s + before.length + sel.length);
  };
  return (
    <div className="format-bar" role="toolbar" aria-label={t.formatBar}>
      <button type="button" className="btn btn-quiet btn-small" title={t.insertEquationHelp} onClick={() => wrap('equation')}>∑ {t.insertEquation}</button>
      <button type="button" className="btn btn-quiet btn-small" title={t.insertCodeHelp} onClick={() => wrap('code')}>{'</>'} {t.insertCode}</button>
    </div>
  );
}

function MultiChoiceBody({ q, set }: { q: MC; set: (p: Partial<MC>, coalesce?: string) => void }) {
  const { t, f } = useI18n();
  const inputs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const [focus, setFocus] = useState<number | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (focus !== null) { inputs.current[focus]?.focus(); setFocus(null); }
  }, [focus, q.choices.length]);

  const choices = q.choices;
  const setChoices = (next: MC['choices'], coalesce?: string) => set({ choices: next }, coalesce);

  const toggleRight = (i: number) => {
    if (q.single) {
      setChoices(choices.map((c, j) => ({ ...c, fraction: j === i ? 1 : c.fraction === 1 ? 0 : c.fraction })));
    } else {
      const right = choices.map((c, j) => (j === i ? !(c.fraction > 0) : c.fraction > 0));
      setChoices(splitRightAnswers(choices, right));
    }
  };
  const setMode = (single: boolean) => {
    if (single === q.single) return;
    if (single) {
      const best = choices.reduce((b, c, i) => (c.fraction > choices[b].fraction ? i : b), 0);
      set({ single, choices: choices.map((c, i) => ({ ...c, fraction: i === best && c.fraction > 0 ? 1 : Math.min(c.fraction, 0) })) });
    } else {
      set({ single, choices: splitRightAnswers(choices, choices.map((c) => c.fraction > 0)) });
    }
  };
  const add = (at: number) => {
    const next = choices.slice();
    next.splice(at, 0, { id: newId(), text: '', fraction: 0, feedback: '' });
    setChoices(next);
    setFocus(at);
  };
  const remove = (i: number) => {
    if (choices.length <= 2) return;
    setChoices(choices.filter((_, j) => j !== i));
    setFocus(Math.max(0, i - 1));
  };
  const onKey = (i: number) => (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); add(i + 1); }
    else if (e.key === 'Backspace' && !e.currentTarget.value && choices.length > 2) { e.preventDefault(); remove(i); }
    else if (e.key === 'ArrowUp' && i > 0 && e.currentTarget.selectionStart === 0) { e.preventDefault(); setFocus(i - 1); }
    else if (e.key === 'ArrowDown' && i < choices.length - 1 && e.currentTarget.selectionEnd === e.currentTarget.value.length) { e.preventDefault(); setFocus(i + 1); }
  };

  return (
    <div className="choices">
      <div className="seg" role="radiogroup" aria-label={t.typeMultichoice}>
        <button type="button" role="radio" aria-checked={q.single} onClick={() => setMode(true)}>{t.oneRight}</button>
        <button type="button" role="radio" aria-checked={!q.single} onClick={() => setMode(false)}>{t.severalRight}</button>
      </div>
      <ol className="choice-list">
        {choices.map((c, i) => {
          const letter = answerLabel(q.numbering, i);
          const right = c.fraction > 0;
          const partial = right && c.fraction < 1;
          return (
            <li key={c.id} className={`choice ${right ? 'right' : ''}`}>
              <div className="choice-row">
                <button type="button" className={`bubble ${q.single ? '' : 'square'}`} aria-pressed={right}
                  aria-label={f(t.markRight, { letter: letter.toUpperCase() })} title={f(t.markRight, { letter: letter.toUpperCase() })}
                  onClick={() => toggleRight(i)}>{q.numbering === 'none' ? '' : letter}</button>
                <AutoText ref={(el) => { inputs.current[i] = el; }} single className="choice-text" value={c.text}
                  placeholder={f(t.answerPlaceholder, { letter: letter.toUpperCase() })}
                  aria-label={f(t.answerPlaceholder, { letter: letter.toUpperCase() })}
                  onChange={(html) => setChoices(choices.map((x, j) => (j === i ? { ...x, text: html } : x)), `choice-${c.id}`)}
                  onKeyDown={onKey(i)} />
                {(partial || c.fraction < 0) && <span className="weight-chip">{pct(c.fraction)}</span>}
                <button type="button" className="icon-btn" aria-expanded={open === c.id} aria-label={f(t.answerDetails, { letter: letter.toUpperCase() })}
                  title={f(t.answerDetails, { letter: letter.toUpperCase() })} onClick={() => setOpen(open === c.id ? null : c.id)}>
                  {c.feedback ? '✎' : '…'}
                </button>
                <button type="button" className="icon-btn" disabled={choices.length <= 2} aria-label={f(t.removeAnswer, { letter: letter.toUpperCase() })}
                  title={f(t.removeAnswer, { letter: letter.toUpperCase() })} onClick={() => remove(i)}>✕</button>
              </div>
              {open === c.id && (
                <div className="choice-details">
                  <div className="field">
                    <label htmlFor={`fb-${c.id}`}>{t.answerFeedback}</label>
                    <AutoText id={`fb-${c.id}`} value={c.feedback} onChange={(html) => setChoices(choices.map((x, j) => (j === i ? { ...x, feedback: html } : x)), `fb-${c.id}`)} />
                  </div>
                  <div className="field weight-field">
                    <label htmlFor={`w-${c.id}`}>{t.weight}</label>
                    <select id={`w-${c.id}`} value={String(c.fraction)}
                      onChange={(e) => setChoices(choices.map((x, j) => (j === i ? { ...x, fraction: Number(e.target.value) } : x)))}>
                      {weightOptions(c.fraction).map((w) => <option key={w} value={String(w)}>{pct(w)}</option>)}
                    </select>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <button type="button" className="btn btn-quiet btn-small add-choice" onClick={() => add(choices.length)}>+ {t.addAnswer}</button>
    </div>
  );
}

/** Moodle's accepted weights, from 100 % down to −100 %, with the current one included as stored. */
function weightOptions(current: number) {
  const all: number[] = [...MOODLE_FRACTIONS, ...MOODLE_FRACTIONS.filter((w) => w > 0).slice().reverse().map((w) => -w)];
  return all.some((w) => Math.abs(w - current) < 1e-6) ? all.map((w) => (Math.abs(w - current) < 1e-6 ? current : w)) : [current, ...all];
}

function TrueFalseBody({ q, set }: { q: TF; set: (p: Partial<TF>, coalesce?: string) => void }) {
  const { t } = useI18n();
  const opts = [
    { value: true, label: t.trueLabel, fb: q.feedbackTrue, key: 'feedbackTrue' as const, fbLabel: t.feedbackIfTrue },
    { value: false, label: t.falseLabel, fb: q.feedbackFalse, key: 'feedbackFalse' as const, fbLabel: t.feedbackIfFalse },
  ];
  return (
    <div className="tf">
      {opts.map((o) => (
        <div key={String(o.value)} className={`tf-opt ${q.correct === o.value ? 'right' : ''}`}>
          <button type="button" className="tf-pick" aria-pressed={q.correct === o.value} onClick={() => set({ correct: o.value })}>
            <span className="bubble" aria-hidden="true" />
            <span className="tf-label">{o.label}</span>
            {q.correct === o.value && <span className="label tf-right">{t.isRight}</span>}
          </button>
          <AutoText className="tf-fb" value={o.fb} placeholder={o.fbLabel} aria-label={o.fbLabel} onChange={(html) => set({ [o.key]: html } as Partial<TF>, o.key)} />
        </div>
      ))}
    </div>
  );
}

/** Types where students can get another try in "interactive" feedback, so hints and a penalty apply. */
const TRIES = new Set(['multichoice', 'shortanswer', 'numerical', 'match', 'randomsamatch', 'gapselect', 'ddwtos', 'ordering', 'multianswer', 'ddimageortext', 'ddmarker']);

function MoreOptions({ draft, onChange, set, fallbackName }: {
  draft: QuestionDraft; onChange: (d: QuestionDraft, coalesce?: string) => void;
  set: (p: Partial<QuestionContent>, coalesce?: string) => void; fallbackName: string;
}) {
  const { t, f } = useI18n();
  const q = draft.content;
  const uid = useId();
  const autoName = nameFromText(q.text, fallbackName);
  const tries = TRIES.has(q.qtype);
  return (
    <div className="more-grid">
      <div className="field">
        <label htmlFor={`name-${uid}`}>{t.questionName}</label>
        <input id={`name-${uid}`} value={q.name === autoName ? '' : q.name} placeholder={autoName} aria-describedby={`name-help-${uid}`}
          onChange={(e) => set({ name: e.target.value.trim() ? e.target.value.slice(0, 255) : autoName }, 'name')} />
      </div>
      <div className="field">
        <label htmlFor={`idn-${uid}`}>{t.idnumber}</label>
        <input id={`idn-${uid}`} value={draft.idnumber ?? ''} maxLength={100}
          onChange={(e) => onChange({ ...draft, idnumber: e.target.value.trim() ? e.target.value : null }, 'idnumber')} />
      </div>
      <p id={`name-help-${uid}`} className="help span2">{t.questionNameHelp}</p>

      <div className="field">
        <label htmlFor={`st-${uid}`}>{t.questionStatus}</label>
        <select id={`st-${uid}`} value={draft.status} aria-describedby={`st-help-${uid}`}
          onChange={(e) => onChange({ ...draft, status: e.target.value as QuestionDraft['status'] })}>
          <option value="ready">{t.statusReady}</option><option value="draft">{t.statusDraft}</option>
        </select>
      </div>
      <TagsField id={`tags-${uid}`} tags={draft.tags} onChange={(tags) => onChange({ ...draft, tags })} />
      <p id={`st-help-${uid}`} className="help span2">{t.draftHelp} {t.tagsHelp}</p>

      {!isInfoOnly(q) && (
        <>
          <div className="field span2">
            <label htmlFor={`gf-${uid}`}>{t.generalFeedback}</label>
            <AutoText id={`gf-${uid}`} value={q.generalFeedback} onChange={(html) => set({ generalFeedback: html }, 'generalFeedback')} aria-describedby={`gf-help-${uid}`} />
          </div>
          <p id={`gf-help-${uid}`} className="help span2">{t.generalFeedbackHelp}</p>
        </>
      )}

      {(q.qtype === 'multichoice' || q.qtype === 'match' || q.qtype === 'randomsamatch' || q.qtype === 'gapselect' || q.qtype === 'ddwtos' || q.qtype === 'ordering' || q.qtype === 'ddimageortext' || q.qtype === 'ddmarker' || q.qtype === 'calculatedmulti') && (['correctFeedback', 'partialFeedback', 'incorrectFeedback'] as const).map((k) => (
        <div key={k} className="field span2">
          <label htmlFor={`${k}-${uid}`}>{t[k]}</label>
          <AutoText id={`${k}-${uid}`} value={q[k]} onChange={(html) => set({ [k]: html } as Partial<QuestionContent>, k)} />
        </div>
      ))}

      {q.qtype === 'multichoice' && (
        <>
          <div className="field">
            <label htmlFor={`num-${uid}`}>{t.numbering}</label>
            <select id={`num-${uid}`} value={q.numbering} onChange={(e) => set({ numbering: e.target.value as MC['numbering'] })}>
              <option value="abc">a, b, c</option><option value="ABCD">A, B, C</option><option value="123">1, 2, 3</option>
              <option value="iii">i, ii, iii</option><option value="IIII">I, II, III</option><option value="none">{t.numberingNone}</option>
            </select>
          </div>
          <label className="check"><input type="checkbox" checked={q.shuffle} onChange={(e) => set({ shuffle: e.target.checked })} /> {t.shuffle}</label>
        </>
      )}
      {q.qtype === 'randomsamatch' && (
        <label className="check"><input type="checkbox" checked={q.showNumCorrect} onChange={(e) => set({ showNumCorrect: e.target.checked })} /> {t.showNumCorrect}</label>
      )}
      {q.qtype === 'match' && (
        <>
          <label className="check"><input type="checkbox" checked={q.shuffle} onChange={(e) => set({ shuffle: e.target.checked })} /> {t.shuffle}</label>
          <label className="check"><input type="checkbox" checked={q.showNumCorrect} onChange={(e) => set({ showNumCorrect: e.target.checked })} /> {t.showNumCorrect}</label>
        </>
      )}

      {tries && 'penalty' in q && (
        <div className="field">
          <label htmlFor={`pen-${uid}`}>{t.penalty}</label>
          <select id={`pen-${uid}`} value={String(q.penalty)} onChange={(e) => set({ penalty: Number(e.target.value) } as Partial<QuestionContent>)}>
            {[...new Set([q.penalty, ...MOODLE_PENALTIES])].map((p) => <option key={p} value={String(p)}>{pct(p)}</option>)}
          </select>
        </div>
      )}

      {tries && (
        <fieldset className="hints span2">
          <legend className="label">{t.hints}</legend>
          <p className="help">{t.hintsHelp}</p>
          {q.hints.map((h, i) => (
            <div key={i} className="hint-row">
              <div className="field">
                <label htmlFor={`hint-${uid}-${i}`}>{f(t.hintN, { n: i + 1 })}</label>
                <AutoText id={`hint-${uid}-${i}`} value={h} onChange={(html) => set({ hints: q.hints.map((x, j) => (j === i ? html : x)) }, `hint-${i}`)} />
              </div>
              <button type="button" className="btn btn-small btn-quiet" onClick={() => set({ hints: q.hints.filter((_, j) => j !== i) })}>{t.remove}</button>
            </div>
          ))}
          <div><button type="button" className="btn btn-small" onClick={() => set({ hints: [...q.hints, ''] })}>+ {t.addHint}</button></div>
        </fieldset>
      )}
    </div>
  );
}

/** Tags as one comma-separated field; committed when the field is left, so typing a comma doesn't jump. */
function TagsField({ id, tags, onChange }: { id: string; tags: string[]; onChange: (tags: string[]) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState(tags.join(', '));
  useEffect(() => setText(tags.join(', ')), [tags]);
  const commit = () => {
    const next = [...new Set(text.split(',').map((x) => x.trim()).filter(Boolean).map((x) => x.slice(0, 50)))];
    if (next.join(',') !== tags.join(',')) onChange(next);
  };
  return (
    <div className="field">
      <label htmlFor={id}>{t.tags}</label>
      <input id={id} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
    </div>
  );
}
