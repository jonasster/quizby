import { useEffect, useState, type ComponentProps } from 'react';
import type { QuestionContent, Slot } from '@quizby/schema';
import { api } from '../api';
import { useI18n } from '../i18n';
import { QuestionCard } from './QuestionCard';

type FixedSlot = Extract<Slot, { kind: 'question' }>;
type Versions = { version: number; status: string; content: QuestionContent }[];

interface Props extends Omit<ComponentProps<typeof QuestionCard>, 'note' | 'readOnly'> {
  slot: FixedSlot;
  onVersion: (version: FixedSlot['version']) => void;
  /** the bank's name when the question isn't from the quiz's own bank */
  fromBank?: string;
}

/**
 * A fixed slot: the question card, plus which version the quiz uses. "Always the latest" edits the question;
 * a fixed older version is shown as it is, since that's what students get.
 */
export function FixedSlotCard({ slot, onVersion, fromBank, draft, ...card }: Props) {
  const { t, f } = useI18n();
  const [versions, setVersions] = useState<Versions | null>(null);
  const load = () => { if (!versions) api.questionVersions(slot.entryId).then((r) => setVersions(r.versions)).catch(() => setVersions([])); };
  // a pinned version has to be fetched to be shown; "latest" only fetches when the list is opened
  useEffect(() => { if (slot.version !== 'latest') load(); }, [slot.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const pinned = slot.version !== 'latest' ? versions?.find((v) => v.version === slot.version) : undefined;
  const shown = pinned ? { ...draft, content: pinned.content } : draft;
  const options = versions ?? (slot.version === 'latest' ? [] : [{ version: slot.version, status: '', content: draft.content }]);

  const note = (
    <>
      <label className="version-pick">
        <span className="label">{t.version}</span>
        <select value={String(slot.version)} onFocus={load} onMouseDown={load}
          onChange={(e) => onVersion(e.target.value === 'latest' ? 'latest' : Number(e.target.value))}>
          <option value="latest">{t.versionLatest}</option>
          {options.map((v) => <option key={v.version} value={String(v.version)}>{f(t.versionFixed, { n: v.version })}</option>)}
        </select>
      </label>
      {fromBank && <span className="chip">{f(t.fromOtherBank, { bank: fromBank })}</span>}
      {pinned && (
        <span className="pinned-note">
          {f(t.pinnedNote, { n: pinned.version })}{' '}
          <button type="button" className="link-btn" onClick={() => onVersion('latest')}>{t.useLatest}</button>
        </span>
      )}
    </>
  );
  return <QuestionCard {...card} draft={shown} readOnly={!!pinned} note={note} />;
}
