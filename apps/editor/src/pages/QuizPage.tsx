import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AUTHORED_TYPES, firstSection, flattenSlots, isInfoOnly, moveSlot, newId, newQuestion, removeSlot, slotList, withSlotList, type SectionInfo, type AuthoredType, type LayoutItem, type QuizDoc } from '@quizby/schema';
import { api, type Bank, type BankListing, type BankQuestion, type QuestionDraft } from '../api';
import { BankBrowser, type RandomPick } from '../bank/BankBrowser';
import { ExportDialog } from '../canvas/ExportDialog';
import { Outline } from '../canvas/Outline';
import { type CardAction } from '../canvas/QuestionCard';
import { FixedSlotCard } from '../canvas/FixedSlotCard';
import { RandomCard } from '../canvas/RandomCard';
import { isAuthored, TYPE_META } from '../canvas/types';
import { useI18n } from '../i18n';
import { QuizSettings } from './QuizSettings';
import { useQuizDoc, type SaveState } from '../useQuizDoc';

type Loaded = {
  id: string; title: string; doc: QuizDoc; revision: number; bank: Bank; categoryId: string;
  questions: Record<string, QuestionDraft>;
  /** which bank each question is in, for questions from other banks */
  bankOf: Record<string, string>;
};

export function QuizPage() {
  const { quizId } = useParams();
  const { t } = useI18n();
  const [loaded, setLoaded] = useState<Loaded | null | 'missing'>(null);
  useEffect(() => {
    (async () => {
      const r = await api.quiz(quizId!);
      const [cats, qs] = await Promise.all([api.categories(r.bank.id), api.bankQuestions(r.bank.id)]);
      const questions: Record<string, QuestionDraft> = {};
      const bankOf: Record<string, string> = {};
      const draftOf = (q: QuestionDraft) => ({ categoryId: q.categoryId, idnumber: q.idnumber, tags: q.tags, status: q.status, content: q.content });
      for (const q of qs.questions) { questions[q.id] = draftOf(q); bankOf[q.id] = r.bank.id; }
      // questions the quiz uses from shared banks and other quizzes
      for (const q of r.questions) if (!questions[q.id]) { questions[q.id] = draftOf(q); bankOf[q.id] = q.bankId; }
      setLoaded({ ...r.quiz, bank: r.bank, categoryId: cats.categories[0].id, questions, bankOf });
    })().catch(() => setLoaded('missing'));
  }, [quizId]);
  if (loaded === null) return null;
  if (loaded === 'missing') return <main className="page"><p className="error">{t.notFound}</p><Link to="/">{t.back}</Link></main>;
  return <Editor key={loaded.id} loaded={loaded} />;
}

function SaveBadge({ state, error, onRetry }: { state: SaveState; error: string | null; onRetry: () => void }) {
  const { t, f } = useI18n();
  if (state === 'failed') return <button type="button" className="save-state failed" onClick={onRetry} title={error ? f(t.saveError, { message: error }) : undefined}>{t.saveFailed}</button>;
  return <span className={`save-state ${state === 'saving' ? 'saving' : ''}`} role="status">{state === 'saving' ? t.saving : t.saved}</span>;
}

function Editor({ loaded }: { loaded: Loaded }) {
  const { t } = useI18n();
  const q = useQuizDoc(loaded.id, loaded);
  const [tab, setTab] = useState<'questions' | 'settings'>('questions');
  const [exporting, setExporting] = useState(false);
  const closeExport = useCallback(() => setExporting(false), []);
  const navigate = useNavigate();

  return (
    <>
      <header className="quiz-bar">
        <Link to="/" className="btn btn-small">← {t.back}</Link>
        <div className="title">
          <span className="label" style={{ color: 'var(--choose-text)' }}>Quiz</span>
          <input aria-label={t.quizTitle} value={q.title} onChange={(e) => q.update({ title: e.target.value || q.title }, 'title')} />
        </div>
        <SaveBadge state={q.state} error={q.error} onRetry={q.retry} />
        <button type="button" className="btn btn-small" onClick={q.undo} disabled={!q.canUndo} title="Ctrl+Z">{t.undo}</button>
        <button type="button" className="btn btn-small" onClick={q.redo} disabled={!q.canRedo} title="Ctrl+Shift+Z">{t.redo}</button>
        {/* the preview reads the quiz from the server, so pending edits are saved first */}
        <button type="button" className="btn btn-small" onClick={() => void q.flush().then(() => navigate(`/quizzes/${loaded.id}/preview`))}>{t.preview}</button>
        <button type="button" className="btn btn-primary" onClick={() => setExporting(true)}>{t.export}</button>
      </header>
      {q.state === 'conflict' && (
        <div className="conflict" role="alert">
          <span>{t.conflict}</span>
          <button type="button" className="btn btn-small" onClick={() => location.reload()}>{t.reload}</button>
        </div>
      )}
      <div className="tabs" role="tablist" aria-label="Quiz">
        <button type="button" role="tab" id="tab-q" aria-controls="panel-q" aria-selected={tab === 'questions'} onClick={() => setTab('questions')}>{t.tabQuestions}</button>
        <button type="button" role="tab" id="tab-s" aria-controls="panel-s" aria-selected={tab === 'settings'} onClick={() => setTab('settings')}>{t.tabSettings}</button>
      </div>

      {tab === 'questions'
        ? <Canvas q={q} categoryId={loaded.categoryId} bank={loaded.bank} bankOf={loaded.bankOf} />
        : <QuizSettings q={q} />}

      {exporting && (
        <ExportDialog quizId={loaded.id} flush={q.flush} onClose={closeExport}
          onGo={(n) => { setExporting(false); setTab('questions'); requestAnimationFrame(() => goTo(n - 1)); }} />
      )}
    </>
  );
}

type Q = ReturnType<typeof useQuizDoc>;

/** Scroll to a question on the canvas and put the cursor in its text. */
function goTo(index: number) {
  const card = document.getElementById(`q-${index + 1}`);
  card?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  card?.querySelector<HTMLTextAreaElement>('.qtext')?.focus({ preventScroll: true });
}

function Canvas({ q, categoryId, bank, bankOf }: { q: Q; categoryId: string; bank: Bank; bankOf: Record<string, string> }) {
  const { t, f } = useI18n();
  const items = slotList(q.doc);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [banks, setBanks] = useState<BankListing[]>([]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  useEffect(() => { api.banks().then((r) => setBanks(r.banks)).catch(() => {}); }, []);
  const bankName = (entryId: string) => {
    const id = picked[entryId] ?? bankOf[entryId];
    if (!id || id === bank.id) return undefined;
    const b = banks.find((x) => x.id === id);
    return b ? (b.kind === 'quiz' ? f(t.bankOfQuiz, { title: b.quizTitle ?? b.name }) : b.name) : undefined;
  };
  const canvasRef = useRef<HTMLDivElement>(null);

  const setItems = (next: LayoutItem[]) => q.update((s) => ({ doc: withSlotList(s.doc, next) }));

  const add = useCallback((qtype: AuthoredType, at?: number) => {
    const entryId = newId();
    q.update((s) => {
      const list = slotList(s.doc);
      const pos = at ?? list.length;
      const item: LayoutItem = { slot: { id: newId(), kind: 'question', entryId, version: 'latest', maxMark: null, requirePrevious: false }, newPage: false };
      const draft: QuestionDraft = { categoryId, idnumber: null, tags: [], status: 'ready', content: newQuestion(qtype, f(t.questionN, { n: pos + 1 })) };
      return { doc: withSlotList(s.doc, [...list.slice(0, pos), item, ...list.slice(pos)]), questions: { ...s.questions, [entryId]: draft } };
    });
    setFocusId(entryId);
  }, [q, categoryId, f, t]);

  /** index of the question the keyboard is in, if any */
  const focusedIndex = () => {
    const el = document.activeElement?.closest<HTMLElement>('[data-index]');
    return el ? Number(el.dataset.index) : null;
  };

  // Alt+M and Alt+T add a question after the one you're in (or at the end).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      // e.code, so the shortcut works whatever the keyboard layout makes of Alt+letter
      if (e.code === 'KeyB') { e.preventDefault(); setPicking(true); return; }
      const type = AUTHORED_TYPES.find((ty) => e.code === `Key${TYPE_META[ty].key}`);
      if (!type) return;
      e.preventDefault();
      const i = focusedIndex();
      add(type, i === null ? undefined : i + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [add]);

  const act = (i: number, a: CardAction) => {
    const item = items[i];
    if (a === 'up' || a === 'down') {
      const to = a === 'up' ? i - 1 : i + 1;
      setItems(moveSlot(items, i, to));
      requestAnimationFrame(() => goTo(to));
    } else if (a === 'remove') {
      // the question stays in the quiz's bank, so undo can bring it straight back
      setItems(removeSlot(items, i));
    } else if (a === 'duplicate' && item.slot.kind === 'random') {
      setItems([...items.slice(0, i + 1), { slot: { ...item.slot, id: newId() }, newPage: false }, ...items.slice(i + 1)]);
    } else if (a === 'duplicate' && item.slot.kind === 'question') {
      const src = q.questions[item.slot.entryId];
      const entryId = newId();
      const content = structuredClone(src.content);
      if (content.qtype === 'multichoice') content.choices = content.choices.map((c) => ({ ...c, id: newId() }));
      content.name = f(t.copyOf, { name: content.name });
      const copy: LayoutItem = { slot: { ...item.slot, id: newId(), entryId, version: 'latest' }, newPage: false };
      q.update((s) => ({
        doc: withSlotList(s.doc, [...items.slice(0, i + 1), copy, ...items.slice(i + 1)]),
        questions: { ...s.questions, [entryId]: { ...src, categoryId, idnumber: null, content } },
      }));
      setFocusId(entryId);
    } else if (a === 'addAfter' && item.slot.kind === 'question') {
      const type = q.questions[item.slot.entryId]?.content.qtype;
      add(type && isAuthored(type) ? type : 'multichoice', i + 1);
    }
  };

  /** Questions from a bank go in after the question you're in (or at the end), as the version they are now: always latest. */
  const insertAt = () => { const i = focusedIndex(); return i === null ? items.length : i + 1; };
  const pick = (qs: BankQuestion[]) => {
    const pos = insertAt();
    const drafts: Record<string, QuestionDraft> = {};
    for (const x of qs) {
      drafts[x.id] = { categoryId: x.categoryId, idnumber: x.idnumber, tags: x.tags, status: x.status, content: x.content };
      q.markSaved(x.id, drafts[x.id]);
    }
    setPicked((p) => ({ ...p, ...Object.fromEntries(qs.map((x) => [x.id, catBank.current.get(x.categoryId) ?? ''])) }));
    const added: LayoutItem[] = qs.map((x) => ({ slot: { id: newId(), kind: 'question', entryId: x.id, version: 'latest', maxMark: null, requirePrevious: false }, newPage: false }));
    q.update((s) => {
      const list = slotList(s.doc);
      return { doc: withSlotList(s.doc, [...list.slice(0, pos), ...added, ...list.slice(pos)]), questions: { ...s.questions, ...drafts } };
    });
  };
  const catBank = useRef(new Map<string, string>());
  useEffect(() => {
    // categories of every bank, so a question picked from another bank shows where it's from
    Promise.all(banks.map((b) => api.categories(b.id).then((r) => r.categories.forEach((c) => catBank.current.set(c.id, b.id))))).catch(() => {});
  }, [banks]);
  const pickRandom = (r: RandomPick) => {
    const pos = insertAt();
    const added: LayoutItem[] = Array.from({ length: r.count }, () => ({
      slot: { id: newId(), kind: 'random', categoryId: r.category.id, includeSubcategories: r.includeSubcategories, tags: r.tags, maxMark: 1 }, newPage: false,
    }));
    setItems([...items.slice(0, pos), ...added, ...items.slice(pos)]);
  };

  const togglePage = (i: number) => setItems(items.map((it, j) => (j === i ? { ...it, newPage: !it.newPage } : it)));
  /** Start a section at slot i (it also starts a page), or end the one that starts there. */
  const toggleSection = (i: number) => setItems(items.map((it, j) => {
    if (j !== i) return it;
    if (it.section) { const { section: _s, ...rest } = it; return rest; }
    return { ...it, newPage: true, section: { id: newId(), heading: '', shuffle: false } };
  }));
  const setSection = (i: number, patch: Partial<SectionInfo>) => {
    if (i === 0 && !items[0]?.section) {
      setItems(items.map((it, j) => (j === 0 ? { ...it, section: { ...firstSection(q.doc), ...patch } } : it)));
    } else setItems(items.map((it, j) => (j === i && it.section ? { ...it, section: { ...it.section, ...patch } } : it)));
  };
  let sectionNo = 0;
  let page = 1;
  // Moodle numbers questions but not information items
  let shown = 0;
  const fixedIds = items.flatMap((it) => (it.slot.kind === 'question' ? [it.slot.entryId] : []));
  const labels = items.map((it) => {
    const c = it.slot.kind === 'question' ? q.questions[it.slot.entryId]?.content : undefined;
    return c && isInfoOnly(c) ? 'i' : String(++shown);
  });

  return (
    <main className="canvas-layout" id="panel-q" role="tabpanel" aria-labelledby="tab-q">
      <aside className="canvas-side">
        {items.length > 0 && <Outline items={items} labels={labels} questions={q.questions} onMove={(a, b) => setItems(moveSlot(items, a, b))} onGo={goTo} />}
      </aside>
      <div className="canvas" ref={canvasRef}>
        {items.length === 0 && <p className="canvas-empty">{t.emptyCanvas}</p>}
        {items.map((item, i) => {
          if (i > 0 && item.newPage) page++;
          const draft = item.slot.kind === 'question' ? q.questions[item.slot.entryId] : undefined;
          return (
            <div key={item.slot.id} data-index={i} className="canvas-item">
              {(i === 0 || item.section) && (
                <SectionHead n={++sectionNo} section={item.section ?? firstSection(q.doc)} first={i === 0}
                  onChange={(patch) => setSection(i, patch)} onRemove={() => toggleSection(i)} />
              )}
              {i > 0 && !item.section && (item.newPage
                ? <div className="page-break on"><span className="label">{f(t.pageN, { n: page })}</span>
                    <button type="button" className="btn btn-quiet btn-small" onClick={() => toggleSection(i)}>+ {t.newSectionHere}</button>
                    <button type="button" className="icon-btn" onClick={() => togglePage(i)} aria-label={f(t.removePageBreak, { n: i + 1 })} title={f(t.removePageBreak, { n: i + 1 })}>✕</button></div>
                : <div className="page-break">
                    <button type="button" className="btn btn-quiet btn-small" onClick={() => togglePage(i)}>+ {t.newPageHere}</button>
                    <button type="button" className="btn btn-quiet btn-small" onClick={() => toggleSection(i)}>+ {t.newSectionHere}</button>
                  </div>)}
              {item.section && i > 0 && <div className="page-break on"><span className="label">{f(t.pageN, { n: page })}</span></div>}
              {i === 0 && <div className="page-break on first"><span className="label">{f(t.pageN, { n: 1 })}</span></div>}
              {item.slot.kind === 'random'
                ? <RandomCard number={i + 1} label={labels[i]} slot={item.slot} first={i === 0} last={i === items.length - 1}
                    draws={items.filter((it) => it.slot.kind === 'random' && item.slot.kind === 'random' && it.slot.categoryId === item.slot.categoryId
                      && it.slot.includeSubcategories === item.slot.includeSubcategories && it.slot.tags.join(',') === item.slot.tags.join(',')).length}
                    exclude={fixedIds}
                    onChange={(slot) => setItems(items.map((it, j) => (j === i ? { ...it, slot } : it)))}
                    onAction={(a) => act(i, a)} />
                : draft
                  ? <FixedSlotCard number={i + 1} label={labels[i]} slot={item.slot} draft={draft} maxMark={item.slot.maxMark} first={i === 0} last={i === items.length - 1}
                      fromBank={bankName(item.slot.entryId)}
                      autoFocus={focusId === item.slot.entryId}
                      onVersion={(version) => setItems(items.map((it, j) => (j === i && it.slot.kind === 'question' ? { ...it, slot: { ...it.slot, version } } : it)))}
                      onChange={(d, key) => q.update((s) => ({ questions: { ...s.questions, [(item.slot as { entryId: string }).entryId]: d } }), key && `${item.slot.id}:${key}`)}
                      onMaxMark={(m) => setItems(items.map((it, j) => (j === i && it.slot.kind === 'question' ? { ...it, slot: { ...it.slot, maxMark: m } } : it)))}
                      onAction={(a) => act(i, a)} />
                  : <article className="qcard"><p className="help">{f(t.questionN, { n: i + 1 })}</p></article>}
            </div>
          );
        })}
        <div className="add-bar" role="group" aria-label={t.addQuestion}>
          <span className="label">{t.addQuestion}</span>
          <button type="button" className="btn add-type" data-ink="arrange" onClick={() => setPicking(true)}>{t.fromBank} <kbd>Alt+B</kbd></button>
          {AUTHORED_TYPES.map((ty) => (
            <button key={ty} type="button" className="btn add-type" data-ink={TYPE_META[ty].ink} onClick={() => add(ty)}>
              {t[TYPE_META[ty].label]} <kbd>Alt+{TYPE_META[ty].key}</kbd>
            </button>
          ))}
        </div>
      </div>
      {picking && (
        <div className="dialog-backdrop" onClick={(e) => e.target === e.currentTarget && setPicking(false)}>
          <section className="dialog bank-drawer" role="dialog" aria-modal="true" aria-labelledby="bank-drawer-title"
            onKeyDown={(e) => e.key === 'Escape' && setPicking(false)}>
            <header className="export-head">
              <h2 id="bank-drawer-title">{t.addFromBank}</h2>
              <button type="button" className="icon-btn" onClick={() => setPicking(false)} aria-label={t.close} autoFocus>✕</button>
            </header>
            <BankBrowser mode="pick" initialBankId={bank.id} inQuiz={new Set(fixedIds)}
              onPick={(qs) => { pick(qs); setPicking(false); }}
              onPickRandom={(r) => { pickRandom(r); setPicking(false); }} />
          </section>
        </div>
      )}
    </main>
  );
}

/** A section's heading (what students see above its first question) and whether its questions are shuffled. */
function SectionHead({ n, section, first, onChange, onRemove }: { n: number; section: SectionInfo; first: boolean; onChange: (p: Partial<SectionInfo>) => void; onRemove: () => void }) {
  const { t, f } = useI18n();
  return (
    <div className="section-head" role="group" aria-label={f(t.sectionN, { n })}>
      <span className="label">{f(t.sectionN, { n })}</span>
      <input className="section-title" value={section.heading} placeholder={t.sectionHeadingPlaceholder} aria-label={f(t.sectionHeadingOf, { n })}
        onChange={(e) => onChange({ heading: e.target.value })} />
      <label className="check"><input type="checkbox" checked={section.shuffle} onChange={(e) => onChange({ shuffle: e.target.checked })} /> {t.shuffleSection}</label>
      {!first && <button type="button" className="icon-btn" onClick={onRemove} aria-label={f(t.removeSection, { n })} title={f(t.removeSection, { n })}>✕</button>}
    </div>
  );
}
