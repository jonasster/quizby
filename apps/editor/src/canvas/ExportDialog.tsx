import { useEffect, useRef, useState } from 'react';
import { api, type Changes, type ExportCheck } from '../api';
import type { Strings } from '../i18n';
import { useI18n } from '../i18n';

interface Props {
  quizId: string;
  /** saves whatever is still pending, so the download has the latest edits */
  flush: () => Promise<void>;
  onClose: () => void;
  onGo: (questionNumber: number) => void;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Before a download: what Moodle will get, what is worth fixing first, and the two formats. */
export function ExportDialog({ quizId, flush, onClose, onGo }: Props) {
  const { t, f } = useI18n();
  const [check, setCheck] = useState<ExportCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    flush().then(() => api.exportCheck(quizId)).then((c) => live && setCheck(c)).catch((e) => live && setError((e as Error).message));
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => { live = false; window.removeEventListener('keydown', onKey); };
  }, [quizId, flush, onClose]);

  return (
    <div className="dialog-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="dialog export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <header className="export-head">
          <h2 id="export-title">{t.exportTitle}</h2>
          <button ref={closeRef} type="button" className="icon-btn" onClick={onClose} aria-label={t.close}>✕</button>
        </header>

        {!check && !error && <p role="status">{t.exportChecking}</p>}
        {error && <p className="error" role="alert">{f(t.error, { message: error })}</p>}
        {check && !check.ok && <p className="error" role="alert">{f(t.cannotExport, { error: check.error })}</p>}

        {check?.ok && (
          <>
            {check.problems.length > 0 && (
              <div className="export-fix" role="group" aria-labelledby="fix-title">
                <h3 id="fix-title">{t.fixFirst}</h3>
                <p className="help">{t.fixFirstHelp}</p>
                <ul>
                  {check.problems.map((p) => (
                    <li key={p.entryId}>
                      <button type="button" className="link-btn" onClick={() => onGo(p.number)}>{f(t.goTo, { n: p.label })}</button>
                      {': '}{p.problems.map((code) => t[`problem_${code}` as const]).join(' ')}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {check.lastExport && <ChangesSince changes={check.lastExport} />}
            <div>
              <h3 className="label">{t.moodleGets}</h3>
              <ul className="export-list">
                {check.slots === 0 ? <li className="warn">{t.emptyQuiz}</li> : <li>{f(t.getsQuestions, { slots: check.slots, pages: check.pages })}</li>}
                {check.slots > 0 && <li>{f(t.getsMarks, { marks: round(check.marks), max: check.maxGrade })}</li>}
                <li>{t.getsSettings}</li>
                <li>{t.getsBank}</li>
              </ul>
            </div>
            <div>
              <h3 className="label">{t.goodToKnow}</h3>
              <ul className="export-list quiet">
                <li>{t.noteNewQuiz}</li>
                <li>{t.noteRestore}</li>
                <li>{t.noteVersions}</li>
              </ul>
            </div>
            <div className="export-actions">
              <a className="btn btn-primary" href={api.exportUrl(quizId, 'mbz')} download>{t.downloadMbz}</a>
              <a className="btn" href={api.exportUrl(quizId, 'xml')} download title={t.exportXmlHelp}>{t.downloadXml}</a>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

/** Settings by their key, as the settings tab names them. */
const SETTING_LABEL: Record<string, keyof Strings> = {
  intro: 'intro', openAt: 'openAt', closeAt: 'closeAt', dueAt: 'dueAt', timeLimitSeconds: 'timeLimit', whenTimeExpires: 'whenTimeExpires',
  gracePeriodSeconds: 'graceMinutes', attempts: 'attempts', gradeMethod: 'gradeMethod', maxGrade: 'maxGrade', gradeToPass: 'gradeToPass',
  gradeItemPerSection: 'gradeItemPerSection', completion: 'sectionCompletion', navigation: 'navigation', behaviour: 'behaviour',
  shuffleAnswers: 'shuffleAnswers', canRedoQuestions: 'canRedo', eachAttemptBuildsOnLast: 'buildOnLast', review: 'sectionReview',
  overallFeedback: 'sectionOverall', password: 'quizPassword', delay1Seconds: 'delay1', delay2Seconds: 'delay2',
};

/** What changed since the copy that's in Moodle, and how to bring Moodle up to date (pass 6, risk 4). */
function ChangesSince({ changes }: { changes: Changes }) {
  const { t, f, lang } = useI18n();
  const when = new Date(changes.at).toLocaleString(lang === 'da' ? 'da-DK' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const value = (key: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return t.valueNone;
    if (typeof v === 'boolean') return v ? t.valueOn : t.valueOff;
    if (typeof v === 'number' && /At$/.test(key)) return new Date(v * 1000).toLocaleString(lang === 'da' ? 'da-DK' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    if (typeof v === 'number' && /Seconds$/.test(key)) return String(Math.round(v / 60));
    if (typeof v === 'number' && key === 'attempts' && v === 0) return t.attemptsUnlimited;
    if (key === 'password') return '••••';
    if (typeof v === 'object') return t.valueChanged;
    return String(v).replace(/<[^>]*>/g, '');
  };
  const lines = [
    ...(changes.title ? [f(t.changedTitle, changes.title)] : []),
    ...changes.settings.map((c) => (typeof c.to === 'object' && c.to !== null
      ? `${t[SETTING_LABEL[c.key] ?? 'tabSettings']}: ${t.valueChanged}`
      : f(t.changedSetting, { label: t[SETTING_LABEL[c.key] ?? 'tabSettings'], from: value(c.key, c.from), to: value(c.key, c.to) }))),
    ...(changes.added.length ? [f(t.changesAdded, { names: changes.added.join(', ') })] : []),
    ...(changes.removed.length ? [f(t.changesRemoved, { names: changes.removed.join(', ') })] : []),
    ...(changes.edited.length ? [f(t.changesEdited, { names: changes.edited.join(', ') })] : []),
    ...(changes.randomChanged ? [t.changesRandom] : []),
    ...(changes.layoutChanged && !changes.added.length && !changes.removed.length ? [t.changesLayout] : []),
  ];
  if (!lines.length) return <p className="help">{f(t.noChanges, { when })}</p>;
  const structure = changes.added.length || changes.removed.length || changes.layoutChanged || changes.randomChanged;
  return (
    <div className="export-changes" role="group" aria-labelledby="changes-title">
      <h3 id="changes-title">{f(t.changesTitle, { when })}</h3>
      <ul className="export-list">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
      <details className="update-how">
        <summary>{t.updateHow}</summary>
        <p>{t.updateIntro}</p>
        <ol>
          <li>{t.updateNoAttempts}</li>
          <li>
            {t.updateWithAttempts}
            <ul>
              {(changes.settings.length > 0 || changes.title) && <li>{t.updateByHandSettings}</li>}
              {changes.edited.length > 0 && <li>{t.updateByHandEdited}</li>}
              {structure && <li>{t.updateByHandStructure}</li>}
            </ul>
          </li>
        </ol>
      </details>
    </div>
  );
}
