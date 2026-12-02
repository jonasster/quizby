import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  filledQuestion, flattenSlots, gradeTries, htmlToText, isCalculated, isInfoOnly, rightAnswer, triesFor, typesetMath, variantCount, variantFor,
  type Behaviour, type Graded, type QuestionContent, type QuizDoc, type Response, type Slot,
} from '@quizby/schema';
import { api, type QuestionDraft } from '../api';
import { answerLabel } from '../canvas/QuestionCard';
import { useI18n, type Strings } from '../i18n';
import { DdImageAnswer, MarkerAnswer } from './ImageAnswers';

type Settings = QuizDoc['settings'];
type Moments = Settings['review']['attempt'];

/** The preview shows Moodle's three common behaviours; the others are shown as the closest of those. */
function previewBehaviour(b: Settings['behaviour']): Behaviour {
  if (b === 'immediatefeedback' || b === 'immediatecbm') return 'immediatefeedback';
  if (b === 'interactive' || b === 'adaptive' || b === 'adaptivenopenalty') return 'interactive';
  return 'deferredfeedback';
}

/** A small seeded shuffle, so a preview attempt keeps its order while it lasts (like a Moodle attempt). */
function shuffled<T>(list: T[], seed: number): T[] {
  const out = list.slice();
  let x = seed || 1;
  for (let i = out.length - 1; i > 0; i--) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    const j = x % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** variant: for the calculated types, the set of wildcard values this attempt got (0 for other types) */
interface Item { slot: Slot; number: number; page: number; label: string; q?: QuestionContent; mark: number; variant: number }

export function PreviewPage() {
  const { quizId } = useParams();
  const { t } = useI18n();
  const [data, setData] = useState<{ title: string; doc: QuizDoc; questions: Record<string, QuestionDraft>; categories: Record<string, string> } | null | 'missing'>(null);
  useEffect(() => {
    (async () => {
      const r = await api.quiz(quizId!);
      const qs = await api.bankQuestions(r.bank.id);
      const questions: Record<string, QuestionDraft> = {};
      for (const q of [...qs.questions, ...r.questions]) questions[q.id] = q;
      // names of the categories random slots draw from
      const categories: Record<string, string> = {};
      for (const { slot } of flattenSlots(r.quiz.doc)) {
        if (slot.kind === 'random' && !categories[slot.categoryId]) {
          categories[slot.categoryId] = (await api.pool(slot.categoryId, false, []).catch(() => null))?.category.name ?? '';
        }
      }
      setData({ title: r.quiz.title, doc: r.quiz.doc, questions, categories });
    })().catch(() => setData('missing'));
  }, [quizId]);
  if (data === null) return null;
  if (data === 'missing') return <main className="page"><p className="error">{t.notFound}</p><Link to="/">{t.back}</Link></main>;
  return <Attempt key={quizId} quizId={quizId!} {...data} />;
}

function Attempt({ quizId, title, doc, questions, categories }: { quizId: string; title: string; doc: QuizDoc; questions: Record<string, QuestionDraft>; categories: Record<string, string> }) {
  const { t, f } = useI18n();
  const s = doc.settings;
  const behaviour = previewBehaviour(s.behaviour);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  const [width, setWidth] = useState<'desktop' | 'phone'>('desktop');
  const [page, setPage] = useState(1);
  const [answers, setAnswers] = useState<Record<string, Response>>({});
  /** submitted tries per slot (immediate and interactive) */
  const [tries, setTries] = useState<Record<string, Response[]>>({});
  /** interactive: a wrong try was checked, waiting for "Try again" */
  const [waiting, setWaiting] = useState<Record<string, boolean>>({});
  const [phase, setPhase] = useState<'attempt' | 'summary' | 'review'>('attempt');
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(id); }, []);

  // Slots in quiz order; shuffled sections shuffle their questions, as Moodle does per attempt.
  const items: Item[] = useMemo(() => {
    const flat = flattenSlots(doc);
    let shown = 0;
    const out: Item[] = [];
    for (const section of doc.sections) {
      const mine = flat.filter((x) => x.section.id === section.id);
      const order = section.shuffle ? shuffled(mine, seed + section.id.length) : mine;
      // a shuffled section keeps its pages; the questions move between its positions
      order.forEach((x, i) => {
        const at = mine[i];
        const q = x.slot.kind === 'question' ? questions[x.slot.entryId]?.content : undefined;
        const mark = x.slot.kind === 'question' ? (x.slot.maxMark ?? q?.defaultMark ?? 0) : x.slot.maxMark;
        // the calculated types: Moodle picks a variant for each attempt
        const variant = q && isCalculated(q) ? variantFor(q, seed + at.number * 7919) : 0;
        out.push({ slot: x.slot, number: at.number, page: at.page, q, mark, variant, label: q && isInfoOnly(q) ? 'i' : String(++shown) });
      });
    }
    return out;
  }, [doc, questions, seed]);
  const pages = [...new Set(items.map((i) => i.page))];
  const onPage = items.filter((i) => i.page === page);

  const restart = () => {
    setSeed(Math.floor(Math.random() * 1e9)); setAnswers({}); setTries({}); setWaiting({}); setPage(1); setPhase('attempt');
    setStartedAt(Date.now());
  };

  /** The mark the question has now: from its submitted tries (immediate, interactive), or its current answer. */
  const graded = (it: Item): Graded | null => {
    if (!it.q) return null;
    const list = behaviour === 'deferredfeedback' || phase === 'review' && !tries[it.slot.id]?.length
      ? (answers[it.slot.id] ? [answers[it.slot.id]] : [])
      : tries[it.slot.id] ?? [];
    return gradeTries(it.q, list, behaviour);
  };
  const finished = (it: Item) => {
    if (!it.q || behaviour === 'deferredfeedback') return phase === 'review';
    const made = tries[it.slot.id] ?? [];
    if (!made.length) return phase === 'review';
    const g = gradeTries(it.q, made, behaviour);
    return phase === 'review' || behaviour === 'immediatefeedback' || g.state === 'right' || made.length >= triesFor(it.q, behaviour);
  };
  const check = (it: Item) => {
    const r = answers[it.slot.id];
    if (!r || !it.q) return;
    const made = [...(tries[it.slot.id] ?? []), r];
    setTries({ ...tries, [it.slot.id]: made });
    const g = gradeTries(it.q, made, behaviour);
    if (behaviour === 'interactive' && g.state !== 'right' && made.length < triesFor(it.q, behaviour)) setWaiting({ ...waiting, [it.slot.id]: true });
  };

  const limit = s.timeLimitSeconds;
  const left = limit ? Math.max(0, limit - Math.floor((now - startedAt) / 1000)) : 0;
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;

  // totals for the review
  const scored = items.filter((i) => i.q && !isInfoOnly(i.q));
  const max = scored.reduce((sum, i) => sum + i.mark, 0);
  const got = scored.reduce((sum, i) => sum + (graded(i)?.fraction ?? 0) * i.mark, 0);
  const grade = max ? (got / max) * s.maxGrade : 0;
  const pending = scored.some((i) => graded(i)?.state === 'needsgrading');
  const band = [...s.overallFeedback].sort((a, b) => b.fromPercent - a.fromPercent).find((b) => (max ? (got / max) * 100 : 0) >= b.fromPercent);
  const round = (n: number) => Math.round(n * 100) / 100;
  const behaviourName: Record<Settings['behaviour'], keyof Strings> = {
    deferredfeedback: 'behaviourDeferred', immediatefeedback: 'behaviourImmediate', interactive: 'behaviourInteractive',
    adaptive: 'behaviourAdaptive', adaptivenopenalty: 'behaviourAdaptiveNoPenalty', deferredcbm: 'behaviourDeferredCbm', immediatecbm: 'behaviourImmediateCbm',
  };

  return (
    <div className="preview">
      <header className="quiz-bar">
        <Link to={`/quizzes/${quizId}`} className="btn btn-small">← {t.backToEditor}</Link>
        <div className="title"><span className="label" style={{ color: 'var(--choose-text)' }}>{t.preview}</span><strong>{title}</strong></div>
        <div className="seg" role="radiogroup" aria-label={t.preview}>
          <button type="button" role="radio" aria-checked={width === 'desktop'} onClick={() => setWidth('desktop')}>{t.previewDesktop}</button>
          <button type="button" role="radio" aria-checked={width === 'phone'} onClick={() => setWidth('phone')}>{t.previewPhone}</button>
        </div>
        <button type="button" className="btn btn-small" onClick={restart}>{t.previewRestart}</button>
      </header>
      <p className="preview-note help">
        {t.previewNote}{' '}
        {previewBehaviour(s.behaviour) !== s.behaviour && f(t.previewBehaviourNote, { behaviour: t[behaviourName[s.behaviour]].toLowerCase(), shown: t[behaviourName[behaviour]].toLowerCase() })}
      </p>

      <div className={`preview-frame ${width}`}>
        <div className="preview-moodle">
          <h1 className="pv-title">{title}</h1>
          {limit > 0 && phase === 'attempt' && <p className="pv-timer" role="timer">{f(t.timeLeft, { time: clock })}</p>}

          {phase === 'attempt' && (
            <>
              <nav className="pv-nav" aria-label={t.qOf.replace(' {n}', '')}>
                {items.map((it) => (
                  <button key={it.slot.id} type="button" className={`pv-navbtn ${it.page === page ? 'here' : ''} ${answers[it.slot.id] ? 'answered' : ''}`}
                    disabled={s.navigation === 'sequential' && it.page !== page} onClick={() => setPage(it.page)}>{it.label}</button>
                ))}
              </nav>
              {onPage.map((it) => (
                <QuestionBox key={it.slot.id} it={it} response={answers[it.slot.id]} categories={categories} behaviour={behaviour}
                  onChange={(r) => setAnswers({ ...answers, [it.slot.id]: r })}
                  locked={finished(it) || waiting[it.slot.id]} triesMade={tries[it.slot.id]?.length ?? 0}
                  graded={behaviour !== 'deferredfeedback' && (tries[it.slot.id]?.length ?? 0) > 0 ? gradeTries(it.q!, tries[it.slot.id], behaviour) : null}
                  review={s.review} moment="during" waiting={!!waiting[it.slot.id]}
                  onCheck={() => check(it)} onTryAgain={() => setWaiting({ ...waiting, [it.slot.id]: false })} />
              ))}
              <div className="pv-pager">
                {s.navigation === 'free' && page > pages[0] && <button type="button" className="btn" onClick={() => setPage(pages[pages.indexOf(page) - 1])}>{t.previous}</button>}
                {page < pages[pages.length - 1]
                  ? <button type="button" className="btn btn-primary" onClick={() => setPage(pages[pages.indexOf(page) + 1])}>{t.next}</button>
                  : <button type="button" className="btn btn-primary" onClick={() => setPhase('summary')}>{t.finishAttempt}</button>}
              </div>
            </>
          )}

          {phase === 'summary' && (
            <section aria-labelledby="pv-sum">
              <h2 id="pv-sum">{t.summaryTitle}</h2>
              <table className="pv-summary">
                <tbody>
                  {items.filter((i) => !i.q || !isInfoOnly(i.q)).map((it) => (
                    <tr key={it.slot.id}><th scope="row">{f(t.qOf, { n: it.label })}</th><td>{answers[it.slot.id] ? t.answerSaved : t.notYetAnswered}</td></tr>
                  ))}
                </tbody>
              </table>
              <div className="pv-pager">
                <button type="button" className="btn" onClick={() => setPhase('attempt')}>{t.returnToAttempt}</button>
                <button type="button" className="btn btn-primary" onClick={() => setPhase('review')}>{t.submitAll}</button>
              </div>
            </section>
          )}

          {phase === 'review' && (
            <section aria-labelledby="pv-rev">
              <h2 id="pv-rev">{t.reviewTitle}</h2>
              <p className="help">{t.reviewShownAs}</p>
              <table className="pv-summary">
                <tbody>
                  {s.review.marks.immediately && <tr><th scope="row">{t.points}</th><td>{f(t.reviewTotal, { marks: round(got), max: round(max) })}</td></tr>}
                  {s.review.marks.immediately && <tr><th scope="row">{t.maxGrade}</th><td>{f(t.reviewGrade, { grade: round(grade), max: s.maxGrade })}{s.gradeToPass > 0 && ` · ${grade >= s.gradeToPass ? t.reviewPassed : t.reviewNotPassed}`}</td></tr>}
                  {s.review.overallFeedback.immediately && band && band.text && <tr><th scope="row">{t.sectionOverall}</th><td dangerouslySetInnerHTML={{ __html: typesetMath(band.text) }} /></tr>}
                </tbody>
              </table>
              {pending && <p className="help">{t.reviewPending}</p>}
              {items.map((it) => (
                <QuestionBox key={it.slot.id} it={it} response={answers[it.slot.id]} categories={categories} behaviour={behaviour}
                  onChange={() => {}} locked triesMade={tries[it.slot.id]?.length ?? 0} graded={graded(it)} review={s.review} moment="immediately"
                  waiting={false} onCheck={() => {}} onTryAgain={() => {}} />
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

const INLINE = new Set(['gapselect', 'ddwtos', 'multianswer']);

const STATE_LABEL: Record<string, keyof Strings> = {
  right: 'stateRight', partial: 'statePartial', wrong: 'stateWrong', needsgrading: 'stateNeedsGrading', notanswered: 'stateNotAnswered',
};

/** One question as Moodle draws it: the info box on the left, the question and its feedback on the right. */
function QuestionBox({ it, response, categories, behaviour, onChange, locked, triesMade, graded, review, moment, waiting, onCheck, onTryAgain }: {
  it: Item; response?: Response; categories: Record<string, string>; behaviour: Behaviour; onChange: (r: Response) => void;
  locked: boolean; triesMade: number; graded: Graded | null; review: Settings['review']; moment: keyof Moments; waiting: boolean;
  onCheck: () => void; onTryAgain: () => void;
}) {
  const { t, f } = useI18n();
  const q = it.q;
  const info = q && isInfoOnly(q);
  const show = (k: keyof Settings['review']) => review[k][moment];
  const state = graded?.state;
  const totalTries = q ? triesFor(q, behaviour) : 1;
  const showFeedback = graded && state && (moment === 'immediately' || triesMade > 0);
  const combined = q && 'correctFeedback' in q && state ? (state === 'right' ? q.correctFeedback : state === 'partial' ? q.partialFeedback : state === 'wrong' ? q.incorrectFeedback : '') : '';
  // the calculated types show their text, feedback and hints with this attempt's values in
  const filled = q && isCalculated(q) && it.variant ? filledQuestion(q, it.variant) : null;
  const text = filled ? filled.text : q?.text ?? '';
  const generalFeedback = filled ? filled.generalFeedback : q?.generalFeedback ?? '';
  const hints = filled ? filled.hints : q?.hints ?? [];
  const hint = q && waiting ? hints[Math.min(triesMade - 1, hints.length - 1)] : '';

  return (
    <article className={`pv-q ${state && showFeedback && show('correctness') ? `pv-is-${state}` : ''}`} aria-labelledby={`pv-q-${it.slot.id}`}>
      <div className="pv-info">
        <h3 id={`pv-q-${it.slot.id}`}>{info ? t.infoBox : f(t.qOf, { n: it.label })}</h3>
        {!info && (
          <p>{showFeedback && state && show('correctness') ? t[STATE_LABEL[state]] : response ? t.answerSaved : t.notYetAnswered}</p>
        )}
        {!info && <p>{showFeedback && graded?.fraction !== null && graded && show('marks')
          ? f(t.markOf, { mark: Math.round((graded.fraction ?? 0) * it.mark * 100) / 100, max: it.mark })
          : show('maxMarks') || moment === 'during' ? f(t.marksOutOf, { n: it.mark }) : ''}</p>}
      </div>
      <div className="pv-content">
        {it.slot.kind === 'random'
          ? <p className="help">{f(t.randomPreview, { category: categories[it.slot.categoryId] ?? '' })}</p>
          : !q ? null : (
            <>
              {/* gaps and Cloze put their answers inside the text, so the answer area draws the text itself */}
              {!INLINE.has(q.qtype) && <div className="pv-text" dangerouslySetInnerHTML={{ __html: typesetMath(text) }} />}
              <Answer q={q} response={response} onChange={onChange} disabled={locked} seed={it.number} variant={it.variant} />
              {filled && isCalculated(q) && (
                <p className="help pv-variant">{f(t.pvValues, { n: it.variant, count: variantCount(q), values: Object.entries(filled.values).map(([k, v]) => `{${k}} = ${v}`).join(', ') })}</p>
              )}
              {behaviour !== 'deferredfeedback' && moment === 'during' && !locked && !info && q.qtype !== 'essay' && (
                <div className="pv-check">
                  <button type="button" className="btn btn-small" disabled={!response} onClick={onCheck}>{t.check}</button>
                  {behaviour === 'interactive' && totalTries > 1 && <span className="help">{f(t.triesLeft, { n: totalTries - triesMade })}</span>}
                </div>
              )}
              {showFeedback && graded && (
                <div className="pv-feedback">
                  {show('specificFeedback') && graded.feedback.map((h, i) => <div key={i} dangerouslySetInnerHTML={{ __html: typesetMath(h) }} />)}
                  {show('specificFeedback') && combined && <div dangerouslySetInnerHTML={{ __html: typesetMath(combined) }} />}
                  {hint && <div className="pv-hint"><strong>{f(t.hintN, { n: triesMade })}:</strong> <span dangerouslySetInnerHTML={{ __html: typesetMath(hint) }} /></div>}
                  {!waiting && show('generalFeedback') && generalFeedback && <div className="pv-general" dangerouslySetInnerHTML={{ __html: typesetMath(generalFeedback) }} />}
                  {!waiting && show('rightAnswer') && rightAnswer(q, it.variant || 1) && <p className="pv-right">{f(t.rightAnswerIs, { answer: rightAnswer(q, it.variant || 1) })}</p>}
                  {waiting && <button type="button" className="btn btn-small" onClick={onTryAgain}>{t.tryAgain}</button>}
                </div>
              )}
            </>
          )}
        {q && q.qtype === 'randomsamatch' && <p className="help">{t.notInPreview}</p>}
      </div>
    </article>
  );
}

/** The answer area for each type, as students get it (shuffled where the question shuffles). */
function Answer({ q, response, onChange, disabled, seed, variant = 0 }: { q: QuestionContent; response?: Response; onChange: (r: Response) => void; disabled: boolean; seed: number; variant?: number }) {
  const { t, f } = useI18n();
  const name = `pv-${seed}`;
  if (q.qtype === 'calculatedmulti') {
    // choices are plain text with their formulas worked out for this variant
    const filled = filledQuestion(q, variant || 1).choices;
    const order = q.shuffle ? shuffled(q.choices, seed * 7 + 3) : q.choices;
    const chosen = response?.qtype === 'calculatedmulti' ? response.choices : [];
    return (
      <fieldset className="pv-answer" disabled={disabled}>
        <legend className="help">{q.single ? t.selectOne : t.selectSeveral}</legend>
        {order.map((c, i) => (
          <label key={c.id} className="pv-option">
            <input type={q.single ? 'radio' : 'checkbox'} name={name} checked={chosen.includes(c.id)}
              onChange={(e) => onChange({ qtype: 'calculatedmulti', variant: variant || 1, choices: q.single ? [c.id] : e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id) })} />
            {q.numbering !== 'none' && <span className="pv-num">{answerLabel(q.numbering, i)}.</span>}
            <span>{filled.find((x) => x.id === c.id)?.text}</span>
          </label>
        ))}
      </fieldset>
    );
  }
  if (q.qtype === 'multichoice') {
    const order = q.shuffle ? shuffled(q.choices, seed * 7 + 3) : q.choices;
    const chosen = response?.qtype === 'multichoice' ? response.choices : [];
    return (
      <fieldset className="pv-answer" disabled={disabled}>
        <legend className="help">{q.single ? t.selectOne : t.selectSeveral}</legend>
        {order.map((c, i) => (
          <label key={c.id} className="pv-option">
            <input type={q.single ? 'radio' : 'checkbox'} name={name} checked={chosen.includes(c.id)}
              onChange={(e) => onChange({ qtype: 'multichoice', choices: q.single ? [c.id] : e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id) })} />
            {q.numbering !== 'none' && <span className="pv-num">{answerLabel(q.numbering, i)}.</span>}
            <span dangerouslySetInnerHTML={{ __html: typesetMath(c.text) }} />
          </label>
        ))}
      </fieldset>
    );
  }
  if (q.qtype === 'truefalse') {
    const v = response?.qtype === 'truefalse' ? response.value : null;
    return (
      <fieldset className="pv-answer" disabled={disabled}>
        <legend className="help">{t.selectOne}</legend>
        {[true, false].map((b) => (
          <label key={String(b)} className="pv-option">
            <input type="radio" name={name} checked={v === b} onChange={() => onChange({ qtype: 'truefalse', value: b })} /> {b ? t.trueLabel : t.falseLabel}
          </label>
        ))}
      </fieldset>
    );
  }
  if (q.qtype === 'shortanswer') {
    const v = response?.qtype === 'shortanswer' ? response.text : '';
    return (
      <label className="pv-answer pv-line">{t.answerLabel}
        <input disabled={disabled} value={v} onChange={(e) => onChange({ qtype: 'shortanswer', text: e.target.value })} />
      </label>
    );
  }
  if (q.qtype === 'numerical' || q.qtype === 'calculated' || q.qtype === 'calculatedsimple') {
    const r: Extract<Response, { qtype: 'numerical' | 'calculated' }> = response?.qtype === 'numerical' || response?.qtype === 'calculated' ? response
      : q.qtype === 'numerical' ? { qtype: 'numerical', text: '', unit: undefined } : { qtype: 'calculated', variant: variant || 1, text: '', unit: undefined };
    const separate = q.unitMode === 'required' && q.unitDisplay !== 'input' && q.units.length > 0;
    return (
      <div className="pv-answer pv-line">
        <label>{t.answerLabel} <input disabled={disabled} inputMode="decimal" value={r.text} onChange={(e) => onChange({ ...r, text: e.target.value })} /></label>
        {separate && (q.unitDisplay === 'select'
          ? <label>{t.unitLabel} <select disabled={disabled} value={r.unit ?? ''} onChange={(e) => onChange({ ...r, unit: e.target.value })}>
              <option value="">{t.choose}</option>{q.units.map((u) => <option key={u.id} value={u.name}>{u.name}</option>)}</select></label>
          : <fieldset disabled={disabled} className="pv-units"><legend className="help">{t.unitLabel}</legend>
              {q.units.map((u) => <label key={u.id} className="pv-option"><input type="radio" name={`${name}-u`} checked={r.unit === u.name} onChange={() => onChange({ ...r, unit: u.name })} /> {u.name}</label>)}
            </fieldset>)}
      </div>
    );
  }
  if (q.qtype === 'match') {
    const stems = q.pairs.filter((p) => !p.extra && p.text.replace(/<[^>]*>/g, '').trim());
    const choices = shuffled([...new Set(q.pairs.map((p) => p.answer.trim()).filter(Boolean))], seed * 13 + 5);
    const order = q.shuffle ? shuffled(stems, seed * 11 + 1) : stems;
    const given = response?.qtype === 'match' ? response.pairs : {};
    return (
      <table className="pv-answer pv-match"><tbody>
        {order.map((p) => (
          <tr key={p.id}>
            <td dangerouslySetInnerHTML={{ __html: typesetMath(p.text) }} />
            <td><select disabled={disabled} value={given[p.id] ?? ''} aria-label={p.text.replace(/<[^>]*>/g, '')}
              onChange={(e) => onChange({ qtype: 'match', pairs: { ...given, [p.id]: e.target.value } })}>
              <option value="">{t.choose}</option>{choices.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></td>
          </tr>
        ))}
      </tbody></table>
    );
  }
  if (q.qtype === 'ddimageortext') return <DdImageAnswer q={q} response={response} onChange={onChange} disabled={disabled} seed={seed} shuffled={shuffled} />;
  if (q.qtype === 'ddmarker') return <MarkerAnswer q={q} response={response} onChange={onChange} disabled={disabled} seed={seed} shuffled={shuffled} />;
  if (q.qtype === 'gapselect' || q.qtype === 'ddwtos') {
    const right = [...q.text.matchAll(/\[\[(\d+)\]\]/g)].map((m) => q.choices[Number(m[1]) - 1]);
    const gaps = response?.qtype === q.qtype ? response.gaps : [];
    const bits = htmlToText(q.text).split(/\[\[\d+\]\]/);
    return (
      <p className="pv-text pv-gaps">
        {bits.map((bit, i) => (
          <span key={i}>{bit}
            {i < right.length && (
              <select disabled={disabled} aria-label={f(t.gapN, { n: i + 1 })} value={gaps[i] ?? ''}
                onChange={(e) => { const next = right.map((_, j) => gaps[j] ?? ''); next[i] = e.target.value; onChange({ qtype: q.qtype, gaps: next }); }}>
                <option value="">{q.qtype === 'ddwtos' ? '   ' : ''}</option>
                {(q.shuffle ? shuffled(q.choices, seed * 17 + i) : q.choices).filter((c) => c.group === right[i]?.group)
                  .map((c) => <option key={c.id} value={c.id}>{c.text}</option>)}
              </select>
            )}
          </span>
        ))}
      </p>
    );
  }
  if (q.qtype === 'ordering') {
    // Moodle counts the order students first see as their answer, so the preview does too
    const order = response?.qtype === 'ordering' ? response.order : shuffled(q.items, seed * 19 + 7).map((i) => i.id);
    if (response?.qtype !== 'ordering' && !disabled) queueMicrotask(() => onChange({ qtype: 'ordering', order }));
    const move = (i: number, d: number) => { const next = order.slice(); [next[i], next[i + d]] = [next[i + d], next[i]]; onChange({ qtype: 'ordering', order: next }); };
    return (
      <ol className={`pv-answer pv-order ${q.layout}`}>
        {order.map((id, i) => {
          const it = q.items.find((x) => x.id === id)!;
          return (
            <li key={id} className="pv-order-item">
              <span dangerouslySetInnerHTML={{ __html: typesetMath(it.text) }} />
              {!disabled && <span className="pv-order-moves">
                <button type="button" className="icon-btn" disabled={i === 0} aria-label={t.moveUp} onClick={() => move(i, -1)}>↑</button>
                <button type="button" className="icon-btn" disabled={i === order.length - 1} aria-label={t.moveDown} onClick={() => move(i, 1)}>↓</button>
              </span>}
            </li>
          );
        })}
      </ol>
    );
  }
  if (q.qtype === 'multianswer') {
    const parts = response?.qtype === 'multianswer' ? response.parts : q.parts.map(() => null);
    const setPart = (i: number, r: Response | null) => { const next = q.parts.map((_, j) => parts[j] ?? null); next[i] = r; onChange({ qtype: 'multianswer', parts: next }); };
    const bits = htmlToText(q.text).split(/(\{#\d+\})/);
    return (
      <p className="pv-text pv-gaps">
        {bits.map((bit, i) => {
          const m = bit.match(/^\{#(\d+)\}$/);
          if (!m) return <span key={i}>{bit}</span>;
          const k = Number(m[1]) - 1;
          const p = q.parts[k];
          if (!p) return <span key={i}>{bit}</span>;
          const r = parts[k];
          if (p.kind === 'shortanswer' || p.kind === 'numerical') {
            const v = r && (r.qtype === 'shortanswer' || r.qtype === 'numerical') ? r.text : '';
            return <input key={i} disabled={disabled} className="pv-inline" size={10} aria-label={f(t.partN, { n: k + 1 })} value={v}
              onChange={(e) => setPart(k, { qtype: p.kind === 'numerical' ? 'numerical' : 'shortanswer', text: e.target.value } as Response)} />;
          }
          const choices = p.shuffle ? shuffled(p.answers, seed * 23 + k) : p.answers;
          const chosen = r?.qtype === 'multichoice' ? r.choices : [];
          if (p.kind === 'multichoice' && p.display === 'dropdown') {
            return (
              <select key={i} disabled={disabled} aria-label={f(t.partN, { n: k + 1 })} value={chosen[0] ?? ''}
                onChange={(e) => setPart(k, e.target.value ? { qtype: 'multichoice', choices: [e.target.value] } : null)}>
                <option value="" />{choices.map((a) => <option key={a.id} value={a.id}>{a.text}</option>)}
              </select>
            );
          }
          return (
            <span key={i} className={`pv-inline-choices ${p.display}`} role="group" aria-label={f(t.partN, { n: k + 1 })}>
              {choices.map((a) => (
                <label key={a.id} className="pv-option">
                  <input type={p.kind === 'multichoice' ? 'radio' : 'checkbox'} disabled={disabled} name={`${name}-p${k}`} checked={chosen.includes(a.id)}
                    onChange={(e) => setPart(k, { qtype: 'multichoice', choices: p.kind === 'multichoice' ? [a.id] : e.target.checked ? [...chosen, a.id] : chosen.filter((x) => x !== a.id) })} />
                  {a.text}
                </label>
              ))}
            </span>
          );
        })}
      </p>
    );
  }
  if (q.qtype === 'essay') {
    const v = response?.qtype === 'essay' ? response.text : '';
    const words = v.trim() ? v.trim().split(/\s+/).length : 0;
    return (
      <div className="pv-answer">
        {q.responseFormat !== 'noinline' && (
          <textarea disabled={disabled} rows={q.lines} className={q.responseFormat === 'monospaced' ? 'mono' : ''}
            value={v || (q.template ? q.template.replace(/<[^>]*>/g, '') : '')}
            onChange={(e) => onChange({ qtype: 'essay', text: e.target.value })} />
        )}
        <p className="help">{f(t.wordCount, { n: words })}{q.minWords ? ` · ${t.minWords}: ${q.minWords}` : ''}{q.maxWords ? ` · ${t.maxWords}: ${q.maxWords}` : ''}</p>
      </div>
    );
  }
  return null;
}
