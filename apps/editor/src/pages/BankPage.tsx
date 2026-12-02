import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type BankQuestion, type QuestionDraft } from '../api';
import { BankBrowser } from '../bank/BankBrowser';
import { QuestionCard } from '../canvas/QuestionCard';
import { useI18n } from '../i18n';

const SAVE_DELAY = 700;

/** One question opened from the bank: edited on the same card as in a quiz, saved a moment after each change. */
function BankEditor({ question, onSaved, onClose }: { question: BankQuestion; onSaved: () => void; onClose: () => void }) {
  const { t, f } = useI18n();
  const [draft, setDraft] = useState<QuestionDraft>({ categoryId: question.categoryId, idnumber: question.idnumber, tags: question.tags, status: question.status, content: question.content });
  const [state, setState] = useState<'saved' | 'saving' | 'failed'>('saved');
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(draft);

  const save = async () => {
    try {
      await api.saveQuestion(question.id, latest.current);
      setState('saved');
      setError(null);
      onSaved();
    } catch (e) {
      setState('failed');
      setError((e as Error).message);
    }
  };
  useEffect(() => () => { if (timer.current) { window.clearTimeout(timer.current); void save(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (d: QuestionDraft) => {
    latest.current = d;
    setDraft(d);
    setState('saving');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { timer.current = undefined; void save(); }, SAVE_DELAY);
  };

  return (
    <section className="bank-editor" aria-label={question.content.name}>
      <header className="bank-editor-head">
        <span className={`save-state ${state === 'saving' ? 'saving' : state === 'failed' ? 'failed' : ''}`} role="status">
          {state === 'saving' ? t.saving : state === 'failed' ? f(t.saveError, { message: error ?? '' }) : t.saved}
        </span>
        <button type="button" className="btn btn-small" onClick={onClose}>{t.closeEditor}</button>
      </header>
      <QuestionCard number={1} label="" draft={draft} maxMark={null} actions={false} first last
        onChange={change} onMaxMark={() => {}} onAction={() => {}} />
    </section>
  );
}

export function BankPage() {
  const { t } = useI18n();
  const [open, setOpen] = useState<BankQuestion | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [name, setName] = useState('');
  const [made, setMade] = useState<string | undefined>(undefined);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const r = await api.createBank(name.trim());
    setName('');
    setMade(r.bank.id);
  };

  return (
    <main className="page wide">
      <div className="page-head">
        <div>
          <h1>{t.banks}</h1>
          <p className="help">{t.banksIntro}</p>
        </div>
        <form className="new-quiz" onSubmit={create}>
          <div className="field"><label htmlFor="bank-name">{t.newBank}</label><input id="bank-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}>{t.create}</button>
        </form>
      </div>
      <div className={`bank-page ${open ? 'editing' : ''}`}>
        <BankBrowser key={made} mode="manage" initialBankId={made} onOpen={setOpen} refresh={refresh} />
        {open && <BankEditor key={open.id} question={open} onSaved={() => setRefresh((n) => n + 1)} onClose={() => setOpen(null)} />}
      </div>
    </main>
  );
}
