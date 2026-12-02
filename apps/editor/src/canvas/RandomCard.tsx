import { useEffect, useState } from 'react';
import type { Slot } from '@quizby/schema';
import { api, type Pool } from '../api';
import { useI18n } from '../i18n';
import type { CardAction } from './QuestionCard';
import { Dice } from './Dice';

type RandomSlot = Extract<Slot, { kind: 'random' }>;

interface Props {
  number: number;
  label: string;
  slot: RandomSlot;
  /** how many random slots in the quiz draw from this category */
  draws: number;
  /** questions the quiz already uses in fixed slots: Moodle doesn't draw those */
  exclude: string[];
  onChange: (slot: RandomSlot) => void;
  onAction: (a: CardAction) => void;
  first: boolean;
  last: boolean;
}

/** A random slot: where it draws from, how many questions are there to draw, and a warning when that's too few. */
export function RandomCard({ number, label, slot, draws, exclude, onChange, onAction, first, last }: Props) {
  const { t, f } = useI18n();
  const [pool, setPool] = useState<Pool | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = exclude.join(',');
  useEffect(() => {
    let live = true;
    api.pool(slot.categoryId, slot.includeSubcategories, key ? key.split(',') : [], { tags: slot.tags })
      .then((p) => live && setPool(p)).catch((e) => live && setError((e as Error).message));
    return () => { live = false; };
  }, [slot.categoryId, slot.includeSubcategories, key, slot.tags.join(',')]);

  const tooFew = pool !== null && pool.ready < draws;
  const name = pool?.category.name ?? '…';

  return (
    <article className="qcard random" data-ink="arrange" id={`q-${number}`} aria-labelledby={`qh-${number}`}>
      <header className="qcard-head">
        <span className="qnum" aria-hidden="true">{label}</span>
        <h3 id={`qh-${number}`} className="label qkind">{f(t.questionN, { n: label })} · {f(t.randomFrom, { category: name })}</h3>
        <label className="qmark">
          <span className="label">{t.points}</span>
          <input type="number" min={0} step="any" value={slot.maxMark}
            onChange={(e) => { const v = Number(e.target.value); if (e.target.value !== '' && v >= 0) onChange({ ...slot, maxMark: v }); }} />
        </label>
        <div className="qactions" role="group" aria-label={f(t.questionActions, { n: label })}>
          <button type="button" className="icon-btn" onClick={() => onAction('up')} disabled={first} aria-label={t.moveUp} title={t.moveUp}>↑</button>
          <button type="button" className="icon-btn" onClick={() => onAction('down')} disabled={last} aria-label={t.moveDown} title={t.moveDown}>↓</button>
          <button type="button" className="icon-btn" onClick={() => onAction('duplicate')} aria-label={t.duplicate} title={t.duplicate}>⧉</button>
          <button type="button" className="icon-btn" onClick={() => onAction('remove')} aria-label={t.removeQuestion} title={t.removeQuestion}>✕</button>
        </div>
      </header>
      <Dice className="random-dice" />
      <p>{t.randomInfo}{pool && <> <span className="help">{f(t.randomBank, { bank: pool.category.bankName })}</span></>}</p>
      {error && <p className="error">{f(t.error, { message: error })}</p>}
      {pool && (
        <ul className="random-facts">
          <li><strong>{f(t.randomPool, { n: pool.ready })}</strong></li>
          {pool.usedInQuiz > 0 && <li>{f(t.randomPoolUsed, { n: pool.usedInQuiz })}</li>}
          {pool.drafts > 0 && <li>{f(t.randomPoolDrafts, { n: pool.drafts })}</li>}
          {pool.names.length > 0 && <li className="help">{f(t.randomExamples, { names: pool.names.join(' · ') })}</li>}
        </ul>
      )}
      {tooFew && <ul className="qproblems"><li>{f(t.randomTooFew, { draws, n: pool!.ready })}</li></ul>}
      <div className="tag-filter" role="group" aria-label={t.tagFilter}>
        <span className="label">{t.tagFilter}</span>
        {slot.tags.length === 0 && <span className="help">{t.tagFilterAny}</span>}
        {slot.tags.map((tag) => (
          <span key={tag} className="chip">{tag}
            <button type="button" className="chip-x" aria-label={f(t.removeTagFilter, { tag })} onClick={() => onChange({ ...slot, tags: slot.tags.filter((x) => x !== tag) })}>✕</button>
          </span>
        ))}
        {pool && pool.tags.filter((x) => !slot.tags.some((y) => y.toLowerCase() === x.toLowerCase())).length > 0 && (
          <select aria-label={t.addTagFilter} value="" onChange={(e) => e.target.value && onChange({ ...slot, tags: [...slot.tags, e.target.value] })}>
            <option value="">{t.addTagFilter} …</option>
            {pool.tags.filter((x) => !slot.tags.some((y) => y.toLowerCase() === x.toLowerCase())).map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
        {slot.tags.length > 0 && <span className="help">{t.tagFilterHelp}</span>}
      </div>
      <label className="check">
        <input type="checkbox" checked={slot.includeSubcategories} onChange={(e) => onChange({ ...slot, includeSubcategories: e.target.checked })} /> {t.includeSub}
      </label>
    </article>
  );
}
