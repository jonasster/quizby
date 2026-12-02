import { useId, useState } from 'react';
import { applyPreset, flattenSlots, htmlToText, matchPreset, textToHtml, type PresetId, type QuizSettings as Settings } from '@quizby/schema';
import { useI18n, type Strings } from '../i18n';
import type { useQuizDoc } from '../useQuizDoc';

type Q = ReturnType<typeof useQuizDoc>;
type Moments = Settings['review']['attempt'];
type ReviewKey = keyof Settings['review'];

const REVIEW_ROWS: [ReviewKey, keyof Strings][] = [
  ['attempt', 'reviewAttempt'], ['correctness', 'reviewCorrectness'], ['maxMarks', 'reviewMaxMarks'], ['marks', 'reviewMarks'],
  ['specificFeedback', 'reviewSpecificFeedback'], ['generalFeedback', 'reviewGeneralFeedback'], ['rightAnswer', 'reviewRightAnswer'], ['overallFeedback', 'reviewOverallFeedback'],
];
const MOMENTS: [keyof Moments, keyof Strings][] = [['during', 'reviewDuring'], ['immediately', 'reviewImmediately'], ['later', 'reviewLater'], ['afterClose', 'reviewAfterClose']];
const PRESET_LABEL: Record<PresetId, [keyof Strings, keyof Strings]> = {
  practice: ['presetPractice', 'presetPracticeHelp'], selftest: ['presetSelfTest', 'presetSelfTestHelp'], exam: ['presetExam', 'presetExamHelp'],
};

/** Unix seconds ↔ the value of a datetime-local field, in the teacher's own time zone. */
const toLocal = (sec: number | null) => {
  if (!sec) return '';
  const d = new Date(sec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocal = (v: string) => (v ? Math.floor(new Date(v).getTime() / 1000) : null);
const num = (v: string, fallback = 0) => (v === '' || Number.isNaN(Number(v)) ? fallback : Math.max(0, Number(v)));

/** Every quiz setting Quizby sends to Moodle, in plain words, with what students will get beside it. */
export function QuizSettings({ q }: { q: Q }) {
  const { t, f, lang } = useI18n();
  const uid = useId();
  const s = q.doc.settings;
  const set = (patch: Partial<Settings>, key?: string) => q.update((snap) => ({ doc: { ...snap.doc, settings: { ...snap.doc.settings, ...patch } } }), key);
  const [applied, setApplied] = useState<PresetId | null>(null);
  const preset = matchPreset(s);
  const id = (k: string) => `${uid}-${k}`;

  const setReview = (row: ReviewKey, moment: keyof Moments, on: boolean) => set({ review: { ...s.review, [row]: { ...s.review[row], [moment]: on } } });
  const bands = s.overallFeedback;
  const setBands = (next: Settings['overallFeedback'], key?: string) => set({ overallFeedback: next }, key);
  const c = s.completion;
  const setCompletion = (patch: Partial<Settings['completion']>) => {
    const next = { ...c, ...patch };
    // the same dependencies Moodle's form has
    if (!next.receiveGrade) next.passGrade = false;
    if (!next.passGrade) next.attemptsExhausted = false;
    set({ completion: next });
  };

  return (
    <main className="quiz-layout" id="panel-s" role="tabpanel" aria-labelledby="tab-s">
      <div className="stack">
        <section className="panel" aria-labelledby={id('presets')}>
          <h2 id={id('presets')}>{t.presets}</h2>
          <div className="presets" role="radiogroup" aria-labelledby={id('presets')}>
            {(Object.keys(PRESET_LABEL) as PresetId[]).map((p) => (
              <button key={p} type="button" role="radio" aria-checked={preset === p} className={`preset ${preset === p ? 'on' : ''}`}
                onClick={() => { q.update((snap) => ({ doc: { ...snap.doc, settings: applyPreset(snap.doc.settings, p) } })); setApplied(p); }}>
                <strong>{t[PRESET_LABEL[p][0]]}</strong>
                <span>{t[PRESET_LABEL[p][1]]}</span>
              </button>
            ))}
            <div className={`preset custom ${preset === null ? 'on' : ''}`} aria-hidden="true"><strong>{t.presetCustom}</strong></div>
          </div>
          {applied && <p className="help" role="status">{f(t.presetApplied, { name: t[PRESET_LABEL[applied][0]] })}</p>}
        </section>

        <section className="panel" aria-labelledby={id('title')}>
          <h2 id={id('title')}>{t.sectionTitle}</h2>
          <div className="field">
            <label htmlFor={id('intro')}>{t.intro}</label>
            <textarea id={id('intro')} value={htmlToText(s.intro)} onChange={(e) => set({ intro: textToHtml(e.target.value) }, 'intro')} aria-describedby={id('intro-help')} />
          </div>
          <p id={id('intro-help')} className="help" style={{ marginTop: 6 }}>{t.introHelp}</p>
        </section>

        <section className="panel" aria-labelledby={id('timing')}>
          <h2 id={id('timing')}>{t.sectionTiming}</h2>
          <div className="row">
            <div className="field"><label htmlFor={id('open')}>{t.openAt}</label>
              <input id={id('open')} type="datetime-local" value={toLocal(s.openAt)} onChange={(e) => set({ openAt: fromLocal(e.target.value) })} /></div>
            <div className="field"><label htmlFor={id('close')}>{t.closeAt}</label>
              <input id={id('close')} type="datetime-local" value={toLocal(s.closeAt)} onChange={(e) => set({ closeAt: fromLocal(e.target.value) })} /></div>
            <div className="field"><label htmlFor={id('due')}>{t.dueAt}</label>
              <input id={id('due')} type="datetime-local" value={toLocal(s.dueAt)} aria-describedby={id('due-help')} onChange={(e) => set({ dueAt: fromLocal(e.target.value) })} /></div>
          </div>
          <p id={id('due-help')} className="help">{t.dueHelp}</p>
          <div className="row">
            <div className="field"><label htmlFor={id('time')}>{t.timeLimit}</label>
              <input id={id('time')} type="number" min={0} placeholder={t.noTimeLimit} value={s.timeLimitSeconds ? s.timeLimitSeconds / 60 : ''}
                onChange={(e) => set({ timeLimitSeconds: Math.round(num(e.target.value) * 60) }, 'time')} /></div>
            {s.timeLimitSeconds > 0 && (
              <div className="field"><label htmlFor={id('expire')}>{t.whenTimeExpires}</label>
                <select id={id('expire')} value={s.whenTimeExpires} onChange={(e) => set({ whenTimeExpires: e.target.value as Settings['whenTimeExpires'], gracePeriodSeconds: e.target.value === 'graceperiod' && !s.gracePeriodSeconds ? 900 : s.gracePeriodSeconds })}>
                  <option value="autosubmit">{t.expireAutosubmit}</option><option value="graceperiod">{t.expireGrace}</option><option value="autoabandon">{t.expireAbandon}</option>
                </select></div>
            )}
            {s.timeLimitSeconds > 0 && s.whenTimeExpires === 'graceperiod' && (
              <div className="field"><label htmlFor={id('grace')}>{t.graceMinutes}</label>
                <input id={id('grace')} type="number" min={1} value={s.gracePeriodSeconds / 60} onChange={(e) => set({ gracePeriodSeconds: Math.round(num(e.target.value, 15) * 60) }, 'grace')} /></div>
            )}
          </div>
        </section>

        <section className="panel" aria-labelledby={id('grade')}>
          <h2 id={id('grade')}>{t.sectionGrade}</h2>
          <div className="row">
            <div className="field"><label htmlFor={id('attempts')}>{t.attempts}</label>
              <select id={id('attempts')} value={s.attempts} onChange={(e) => set({ attempts: Number(e.target.value) })}>
                <option value={0}>{t.attemptsUnlimited}</option>
                {Array.from({ length: 10 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
              </select></div>
            <div className="field"><label htmlFor={id('method')}>{t.gradeMethod}</label>
              <select id={id('method')} value={s.gradeMethod} onChange={(e) => set({ gradeMethod: e.target.value as Settings['gradeMethod'] })}>
                <option value="highest">{t.gradeHighest}</option><option value="average">{t.gradeAverage}</option>
                <option value="first">{t.gradeFirst}</option><option value="last">{t.gradeLast}</option>
              </select></div>
            <div className="field"><label htmlFor={id('max')}>{t.maxGrade}</label>
              <input id={id('max')} type="number" min={0} step="any" value={s.maxGrade} onChange={(e) => set({ maxGrade: num(e.target.value, s.maxGrade) }, 'max')} /></div>
            <div className="field"><label htmlFor={id('pass')}>{t.gradeToPass}</label>
              <input id={id('pass')} type="number" min={0} step="any" value={s.gradeToPass} onChange={(e) => set({ gradeToPass: num(e.target.value) }, 'pass')} /></div>
          </div>
          <label className="check"><input type="checkbox" checked={s.gradeItemPerSection} onChange={(e) => set({ gradeItemPerSection: e.target.checked })} aria-describedby={id('gis-help')} /> {t.gradeItemPerSection}</label>
          <p id={id('gis-help')} className="help">{t.gradeItemPerSectionHelp}</p>
        </section>

        <section className="panel" aria-labelledby={id('behaviour')}>
          <h2 id={id('behaviour')}>{t.sectionBehaviour}</h2>
          <div className="row">
            <div className="field"><label htmlFor={id('beh')}>{t.behaviour}</label>
              <select id={id('beh')} value={s.behaviour} onChange={(e) => set({ behaviour: e.target.value as Settings['behaviour'] })}>
                <option value="deferredfeedback">{t.behaviourDeferred}</option>
                <option value="immediatefeedback">{t.behaviourImmediate}</option>
                <option value="interactive">{t.behaviourInteractive}</option>
                <option value="adaptive">{t.behaviourAdaptive}</option>
                <option value="adaptivenopenalty">{t.behaviourAdaptiveNoPenalty}</option>
                <option value="deferredcbm">{t.behaviourDeferredCbm}</option>
                <option value="immediatecbm">{t.behaviourImmediateCbm}</option>
              </select></div>
            <div className="field"><label htmlFor={id('nav')}>{t.navigation}</label>
              <select id={id('nav')} value={s.navigation} onChange={(e) => set({ navigation: e.target.value as Settings['navigation'] })}>
                <option value="free">{t.navFree}</option><option value="sequential">{t.navSequential}</option>
              </select></div>
          </div>
          <label className="check"><input type="checkbox" checked={s.shuffleAnswers} onChange={(e) => set({ shuffleAnswers: e.target.checked })} /> {t.shuffleAnswers}</label>
          {['interactive', 'immediatefeedback', 'immediatecbm'].includes(s.behaviour) && (
            <label className="check"><input type="checkbox" checked={s.canRedoQuestions} onChange={(e) => set({ canRedoQuestions: e.target.checked })} /> {t.canRedo}</label>
          )}
          {s.attempts !== 1 && (
            <label className="check"><input type="checkbox" checked={s.eachAttemptBuildsOnLast} onChange={(e) => set({ eachAttemptBuildsOnLast: e.target.checked })} /> {t.buildOnLast}</label>
          )}
        </section>

        <section className="panel" aria-labelledby={id('review')}>
          <h2 id={id('review')}>{t.sectionReview}</h2>
          <p className="help">{t.reviewHelp}</p>
          <table className="review-grid">
            <thead><tr><th />{MOMENTS.map(([k, label]) => <th key={k} scope="col">{t[label]}</th>)}</tr></thead>
            <tbody>
              {REVIEW_ROWS.map(([row, label]) => (
                <tr key={row}>
                  <th scope="row">{t[label]}</th>
                  {MOMENTS.map(([moment, mlabel]) => (
                    <td key={moment}>
                      <input type="checkbox" checked={s.review[row][moment]} aria-label={`${t[label]}: ${t[mlabel]}`}
                        onChange={(e) => setReview(row, moment, e.target.checked)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="panel" aria-labelledby={id('overall')}>
          <h2 id={id('overall')}>{t.sectionOverall}</h2>
          <p className="help">{t.overallHelp}</p>
          <div className="stack">
            {bands.map((b, i) => (
              <div key={i} className="band-row">
                <div className="field band-from"><label htmlFor={id(`bf-${i}`)}>{t.fromPercent}</label>
                  <input id={id(`bf-${i}`)} type="number" min={0} max={100} value={b.fromPercent}
                    onChange={(e) => setBands(bands.map((x, j) => (j === i ? { ...x, fromPercent: Math.min(100, num(e.target.value)) } : x)), `bf-${i}`)} /></div>
                <div className="field"><label htmlFor={id(`bt-${i}`)}>{t.overallText}</label>
                  <input id={id(`bt-${i}`)} value={htmlToText(b.text)} onChange={(e) => setBands(bands.map((x, j) => (j === i ? { ...x, text: textToHtml(e.target.value) } : x)), `bt-${i}`)} /></div>
                <button type="button" className="btn btn-small btn-quiet" onClick={() => setBands(bands.filter((_, j) => j !== i))}>{t.remove}</button>
              </div>
            ))}
            <div><button type="button" className="btn btn-small"
              onClick={() => setBands([...bands, { fromPercent: bands.length ? 0 : 50, text: '' }].sort((a, z) => z.fromPercent - a.fromPercent))}>+ {t.addBand}</button></div>
          </div>
        </section>

        <section className="panel" aria-labelledby={id('completion')}>
          <h2 id={id('completion')}>{t.sectionCompletion}</h2>
          <p className="help">{t.completionHelp}</p>
          <div className="row">
            <div className="field"><label htmlFor={id('cmode')}>{t.completionMode}</label>
              <select id={id('cmode')} value={c.mode} onChange={(e) => setCompletion({ mode: e.target.value as Settings['completion']['mode'] })}>
                <option value="none">{t.completionNone}</option><option value="manual">{t.completionManual}</option><option value="auto">{t.completionAuto}</option>
              </select></div>
            {c.mode === 'auto' && (
              <div className="field"><label htmlFor={id('cmin')}>{t.completionMinAttempts}</label>
                <input id={id('cmin')} type="number" min={0} value={c.minAttempts || ''} placeholder="0"
                  onChange={(e) => setCompletion({ minAttempts: Math.round(num(e.target.value)) })} /></div>
            )}
          </div>
          {c.mode === 'auto' && (
            <div className="stack" style={{ gap: 2 }}>
              <label className="check"><input type="checkbox" checked={c.receiveGrade} onChange={(e) => setCompletion({ receiveGrade: e.target.checked })} /> {t.completionGrade}</label>
              {c.receiveGrade && <label className="check"><input type="checkbox" checked={c.passGrade} onChange={(e) => setCompletion({ passGrade: e.target.checked })} /> {t.completionPass}</label>}
              {c.passGrade && <label className="check"><input type="checkbox" checked={c.attemptsExhausted} onChange={(e) => setCompletion({ attemptsExhausted: e.target.checked })} /> {t.completionExhausted}</label>}
              {c.passGrade && !s.gradeToPass && <p className="qproblems">{t.completionNeedsPass}</p>}
            </div>
          )}
        </section>

        <section className="panel" aria-labelledby={id('restrict')}>
          <h2 id={id('restrict')}>{t.sectionRestrictions}</h2>
          <div className="row">
            <div className="field"><label htmlFor={id('pw')}>{t.quizPassword}</label>
              <input id={id('pw')} value={s.password} autoComplete="off" aria-describedby={id('pw-help')} onChange={(e) => set({ password: e.target.value }, 'pw')} /></div>
            <div className="field"><label htmlFor={id('d1')}>{t.delay1}</label>
              <input id={id('d1')} type="number" min={0} value={s.delay1Seconds / 60 || ''} placeholder="0" onChange={(e) => set({ delay1Seconds: Math.round(num(e.target.value) * 60) }, 'd1')} /></div>
            <div className="field"><label htmlFor={id('d2')}>{t.delay2}</label>
              <input id={id('d2')} type="number" min={0} value={s.delay2Seconds / 60 || ''} placeholder="0" onChange={(e) => set({ delay2Seconds: Math.round(num(e.target.value) * 60) }, 'd2')} /></div>
          </div>
          <p id={id('pw-help')} className="help">{t.quizPasswordHelp}</p>
        </section>
      </div>

      <aside className="stack" aria-label={t.studentsGet}>
        <Summary s={s} q={q} lang={lang} />
      </aside>
    </main>
  );
}

/** What students will get, as sentences. */
function Summary({ s, q, lang }: { s: Settings; q: Q; lang: string }) {
  const { t, f } = useI18n();
  const slots = flattenSlots(q.doc);
  const when = (sec: number) => new Date(sec * 1000).toLocaleString(lang === 'da' ? 'da-DK' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const method = { highest: t.gradeHighest, average: t.gradeAverage, first: t.gradeFirst, last: t.gradeLast }[s.gradeMethod].toLowerCase();
  const behaviours: Record<Settings['behaviour'], string> = {
    deferredfeedback: t.behaviourDeferred, immediatefeedback: t.behaviourImmediate, interactive: t.behaviourInteractive,
    adaptive: t.behaviourAdaptive, adaptivenopenalty: t.behaviourAdaptiveNoPenalty, deferredcbm: t.behaviourDeferredCbm, immediatecbm: t.behaviourImmediateCbm,
  };
  const moments = (m: Moments) => {
    const parts = MOMENTS.filter(([k]) => m[k]).map(([, label]) => t[label].toLowerCase());
    return parts.length ? parts.join(', ') : t.summaryNever;
  };
  const c = s.completion;
  const rule = c.mode === 'manual' ? t.summaryCompletionManual : [
    c.attemptsExhausted ? t.ruleExhausted : c.passGrade ? t.rulePass : c.receiveGrade ? t.ruleGrade : '',
    c.minAttempts ? f(t.ruleMin, { n: c.minAttempts }) : '',
  ].filter(Boolean).join(', ');
  return (
    <section className="summary">
      <h3>{t.studentsGet}</h3>
      <ul>
        <li>{f(t.quizCount, { slots: slots.length, pages: slots.length ? slots[slots.length - 1].page : 0, grade: s.maxGrade })}</li>
        {s.openAt && <li>{f(t.summaryOpens, { when: when(s.openAt) })}</li>}
        {s.closeAt && <li>{f(t.summaryCloses, { when: when(s.closeAt) })}</li>}
        {s.dueAt && <li>{f(t.summaryDue, { when: when(s.dueAt) })}</li>}
        <li>{s.attempts ? f(t.summaryAttempts, { n: s.attempts, method }) : f(t.summaryAttemptsUnlimited, { method })}</li>
        <li>{f(t.summaryFeedback, { when: behaviours[s.behaviour].toLowerCase() })}</li>
        {s.timeLimitSeconds > 0 && <li>{f(t.summaryTime, { min: Math.round(s.timeLimitSeconds / 60) })}</li>}
        {s.timeLimitSeconds > 0 && s.whenTimeExpires === 'graceperiod' && <li>{f(t.summaryGrace, { min: Math.round(s.gracePeriodSeconds / 60) })}</li>}
        <li>{f(t.summaryReviewMarks, { when: moments(s.review.marks) })}</li>
        <li>{f(t.summaryReviewRight, { when: moments(s.review.rightAnswer) })}</li>
        <li>{s.gradeToPass ? f(t.summaryPass, { pass: s.gradeToPass, max: s.maxGrade }) : t.summaryNoPass}</li>
        {s.gradeItemPerSection && <li>{t.summarySections}</li>}
        {s.navigation === 'sequential' && <li>{t.summaryNav}</li>}
        {s.password && <li>{t.summaryPassword}</li>}
        {c.mode !== 'none' && rule && <li>{f(t.summaryCompletion, { rule })}</li>}
      </ul>
    </section>
  );
}
