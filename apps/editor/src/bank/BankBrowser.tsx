import { useCallback, useEffect, useMemo, useState } from 'react';
import { AUTHORED_TYPES, htmlToText, isInfoOnly, newId, newQuestion, type AuthoredType } from '@quizby/schema';
import { api, type BankListing, type BankQuestion, type Category, type ImportReport } from '../api';
import { useI18n } from '../i18n';
import { isAuthored, TYPE_META } from '../canvas/types';

export interface RandomPick { category: Category; count: number; includeSubcategories: boolean; tags: string[] }

interface Props {
  mode: 'manage' | 'pick';
  /** the bank to open first (in a quiz: the quiz's own) */
  initialBankId?: string;
  /** questions already in the quiz being edited */
  inQuiz?: Set<string>;
  onPick?: (questions: BankQuestion[]) => void;
  onPickRandom?: (pick: RandomPick) => void;
  /** manage mode: open a question for editing */
  onOpen?: (q: BankQuestion) => void;
  /** bumps when the page saved a question, so the list reloads */
  refresh?: number;
}

/** Categories as a tree, depth-first, with their depth for indenting. */
function tree(cats: Category[]) {
  const out: { cat: Category; depth: number }[] = [];
  const visit = (parent: string | null, depth: number) => {
    cats.filter((c) => c.parentId === parent).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .forEach((c) => { out.push({ cat: c, depth }); visit(c.id, depth + 1); });
  };
  visit(null, 0);
  // categories whose parent is missing still show, at the top
  cats.filter((c) => !out.some((o) => o.cat.id === c.id)).forEach((c) => out.push({ cat: c, depth: 0 }));
  return out;
}

/**
 * Browse a bank: categories on the left, the questions on the right with search and filters. In manage mode
 * the selection can be moved, tagged, marked ready or draft, or deleted; in pick mode it's added to a quiz,
 * or a category becomes a random slot.
 */
export function BankBrowser({ mode, initialBankId, inQuiz, onPick, onPickRandom, onOpen, refresh }: Props) {
  const { t, f } = useI18n();
  const [banks, setBanks] = useState<BankListing[]>([]);
  const [bankId, setBankId] = useState<string | undefined>(initialBankId);
  const [cats, setCats] = useState<Category[]>([]);
  const [questions, setQuestions] = useState<BankQuestion[] | null>(null);
  const [catId, setCatId] = useState<string | 'all'>('all');
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [tag, setTag] = useState('');
  const [status, setStatus] = useState<'' | 'ready' | 'draft'>('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [newCat, setNewCat] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [randomCount, setRandomCount] = useState(1);
  const [includeSub, setIncludeSub] = useState(false);
  /** every bank's categories, so questions can move to a shared bank (or back) */
  const [allCats, setAllCats] = useState<Record<string, Category[]>>({});
  const [importing, setImporting] = useState<File | null>(null);

  const loadBanks = useCallback(() => api.banks().then((r) => {
    setBanks(r.banks);
    setBankId((cur) => cur ?? r.banks[0]?.id);
  }), []);
  useEffect(() => { void loadBanks(); }, [loadBanks]);
  useEffect(() => {
    if (mode !== 'manage' || !banks.length) return;
    Promise.all(banks.map((b) => api.categories(b.id).then((r) => [b.id, r.categories] as const)))
      .then((pairs) => setAllCats(Object.fromEntries(pairs))).catch(() => {});
  }, [banks, mode]);

  const load = useCallback(async () => {
    if (!bankId) return;
    const [c, q] = await Promise.all([api.categories(bankId), api.bankQuestions(bankId)]);
    setCats(c.categories);
    setQuestions(q.questions);
  }, [bankId]);
  useEffect(() => {
    setQuestions(null); setSelected(new Set()); setCatId('all');
    load().catch((e) => setError((e as Error).message));
  }, [load]);
  useEffect(() => { if (refresh) void load(); }, [refresh, load]);

  const rows = tree(cats);
  const inCat = useMemo(() => {
    if (catId === 'all') return null;
    const ids = new Set([catId]);
    if (includeSub || mode === 'manage') {
      // the list shows a category with everything inside it
      let grew = true;
      while (grew) { grew = false; for (const c of cats) if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) { ids.add(c.id); grew = true; } }
    }
    return ids;
  }, [catId, cats, includeSub, mode]);

  const allTags = useMemo(() => [...new Set((questions ?? []).flatMap((q) => q.tags))].sort(), [questions]);
  const types = useMemo(() => [...new Set((questions ?? []).map((q) => q.content.qtype))], [questions]);
  const needle = search.trim().toLowerCase();
  const shown = (questions ?? []).filter((q) =>
    (!inCat || inCat.has(q.categoryId))
    && (!type || q.content.qtype === type)
    && (!tag || q.tags.includes(tag))
    && (!status || q.status === status)
    && (!needle || `${q.content.name} ${htmlToText(q.content.text)} ${q.idnumber ?? ''}`.toLowerCase().includes(needle)),
  ).sort((a, b) => b.updatedAt - a.updatedAt);
  const chosen = shown.filter((q) => selected.has(q.id));

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); await Promise.all([load(), loadBanks()]); } catch (e) { setError((e as Error).message); }
  };
  const directCount = (id: string) => (questions ?? []).filter((q) => q.categoryId === id).length;
  const catName = (id: string) => cats.find((c) => c.id === id)?.name ?? '';
  const bankLabel = (b: BankListing) => (b.kind === 'quiz' ? f(t.bankOfQuiz, { title: b.quizTitle ?? b.name }) : b.name);
  const currentCat = catId !== 'all' ? cats.find((c) => c.id === catId) : undefined;

  /** A new question straight into this bank: the chosen category, or the bank's first one; it opens to be written. */
  const createQuestion = (qtype: AuthoredType) => void run(async () => {
    const categoryId = currentCat?.id ?? rows[0]?.cat.id;
    if (!categoryId) return;
    const id = newId();
    const draft = { categoryId, idnumber: null, tags: [], status: 'ready' as const, content: newQuestion(qtype, t.newQuestion) };
    await api.createQuestion(id, draft);
    onOpen?.({ ...draft, id, version: 1, usedIn: [], updatedAt: Date.now() });
  });

  return (
    <div className={`bank ${mode}`}>
      <aside className="bank-side">
        <div className="field">
          <label htmlFor="bank-pick">{t.banks}</label>
          <select id="bank-pick" value={bankId ?? ''} onChange={(e) => setBankId(e.target.value)}>
            {(['shared', 'quiz'] as const).map((kind) => {
              const list = banks.filter((b) => b.kind === kind);
              return list.length ? (
                <optgroup key={kind} label={kind === 'shared' ? t.sharedBanks : t.quizBanks}>
                  {list.map((b) => <option key={b.id} value={b.id}>{bankLabel(b)} ({b.questions})</option>)}
                </optgroup>
              ) : null;
            })}
          </select>
        </div>
        <nav aria-label={t.categories}>
          <h3 className="label">{t.categories}</h3>
          <ul className="cat-tree">
            <li><button type="button" className={catId === 'all' ? 'on' : ''} aria-current={catId === 'all'} onClick={() => setCatId('all')}>
              {t.allCategories} <span className="count">{questions?.length ?? ''}</span></button></li>
            {rows.map(({ cat, depth }) => (
              <li key={cat.id} style={{ paddingLeft: depth * 14 }}>
                <button type="button" className={catId === cat.id ? 'on' : ''} aria-current={catId === cat.id} onClick={() => setCatId(cat.id)}>
                  {cat.name} <span className="count">{directCount(cat.id)}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {mode === 'manage' && bankId && (
          <form className="cat-new" onSubmit={(e) => { e.preventDefault(); if (newCat.trim()) void run(async () => { await api.createCategory(bankId, newCat.trim(), currentCat?.id ?? null); setNewCat(''); }); }}>
            <div className="field">
              <label htmlFor="cat-new">{currentCat ? `${t.newCategory} · ${t.subcategoryOf} “${currentCat.name}”` : t.newCategory}</label>
              <input id="cat-new" value={newCat} onChange={(e) => setNewCat(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-small" disabled={!newCat.trim()}>{t.create}</button>
          </form>
        )}
        {mode === 'manage' && currentCat && (
          <div className="cat-actions">
            <button type="button" className="btn btn-small btn-quiet" onClick={() => {
              const name = prompt(t.categoryName, currentCat.name);
              if (name?.trim()) void run(() => api.updateCategory(currentCat.id, { name: name.trim() }));
            }}>{t.renameCategory}</button>
            <button type="button" className="btn btn-small btn-quiet" onClick={() => void run(async () => { await api.deleteCategory(currentCat.id); setCatId('all'); })}>{t.deleteCategory}</button>
          </div>
        )}
        {bankId && (
          <p className="help">
            <a href={api.bankXmlUrl(bankId, currentCat?.id)} download>{t.exportBankXml}</a>
            <br />{t.exportBankHelp}
          </p>
        )}
      </aside>

      <section className="bank-main" aria-label={t.tabQuestions}>
        <div className="bank-filters" role="search">
          <input type="search" aria-label={t.search} placeholder={t.search} value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label={t.anyType} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">{t.anyType}</option>
            {types.map((ty) => <option key={ty} value={ty}>{isAuthored(ty) ? t[TYPE_META[ty].label] : ty}</option>)}
          </select>
          <select aria-label={t.anyTag} value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">{t.anyTag}</option>
            {allTags.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <select aria-label={t.anyStatus} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="">{t.anyStatus}</option><option value="ready">{t.statusReady}</option><option value="draft">{t.statusDraft}</option>
          </select>
        </div>

        {error && <p className="error" role="alert">{f(t.error, { message: error })}</p>}

        {mode === 'pick' && currentCat && onPickRandom && (
          <div className="random-add">
            <span>{f(t.addRandom, { category: currentCat.name })}{tag && <> · {t.tagFilter} <span className="chip">{tag}</span></>}</span>
            <label className="inline-field">{t.randomCount}
              <input type="number" min={1} max={50} value={randomCount} onChange={(e) => setRandomCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
            </label>
            <label className="check"><input type="checkbox" checked={includeSub} onChange={(e) => setIncludeSub(e.target.checked)} /> {t.includeSub}</label>
            <button type="button" className="btn btn-small" onClick={() => onPickRandom({ category: currentCat, count: randomCount, includeSubcategories: includeSub, tags: tag ? [tag] : [] })}>+ {t.fromBank}</button>
          </div>
        )}

        {mode === 'manage' && onOpen && (
          <div className="bank-new">
            <select aria-label={t.newQuestion} value="" onChange={(e) => e.target.value && createQuestion(e.target.value as AuthoredType)}>
              <option value="">+ {currentCat ? f(t.newQuestionIn, { category: currentCat.name }) : t.newQuestion} …</option>
              {AUTHORED_TYPES.map((ty) => <option key={ty} value={ty}>{t[TYPE_META[ty].label]}</option>)}
            </select>
            <label className="btn btn-small import-btn">
              {t.importXml}
              <input type="file" accept=".xml,application/xml,text/xml" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setImporting(f); }} />
            </label>
          </div>
        )}
        {importing && bankId && (
          <ImportDialog file={importing} bankId={bankId} bankName={banks.find((b) => b.id === bankId) ? bankLabel(banks.find((b) => b.id === bankId)!) : ''}
            into={currentCat} onClose={() => setImporting(null)} onDone={() => void Promise.all([load(), loadBanks()])} />
        )}

        <div className="bank-bulk" aria-live="polite">
          <label className="check">
            <input type="checkbox" checked={shown.length > 0 && chosen.length === shown.length}
              onChange={(e) => setSelected(e.target.checked ? new Set(shown.filter((q) => !inQuiz?.has(q.id)).map((q) => q.id)) : new Set())} />
            {t.selectAll}
          </label>
          {chosen.length > 0 && <span className="label">{f(t.selected, { n: chosen.length })}</span>}
          {mode === 'pick' && chosen.length > 0 && (
            <button type="button" className="btn btn-primary btn-small" onClick={() => { onPick?.(chosen); setSelected(new Set()); }}>{f(t.addN, { n: chosen.length })}</button>
          )}
          {mode === 'manage' && chosen.length > 0 && (
            <>
              <select aria-label={t.moveTo} value="" onChange={(e) => e.target.value && void run(() => api.bulkQuestions({ ids: chosen.map((q) => q.id), categoryId: e.target.value }))}>
                <option value="">{t.moveTo} …</option>
                {banks.map((b) => (
                  <optgroup key={b.id} label={bankLabel(b)}>
                    {tree(allCats[b.id] ?? (b.id === bankId ? cats : [])).map(({ cat, depth }) => <option key={cat.id} value={cat.id}>{' '.repeat(depth)}{cat.name}</option>)}
                  </optgroup>
                ))}
              </select>
              <form className="tag-add" onSubmit={(e) => { e.preventDefault(); const tg = tagInput.trim(); if (tg) void run(async () => { await api.bulkQuestions({ ids: chosen.map((q) => q.id), addTags: [tg] }); setTagInput(''); }); }}>
                <input aria-label={t.tagName} placeholder={t.tagName} value={tagInput} onChange={(e) => setTagInput(e.target.value)} list="bank-tags" />
                <datalist id="bank-tags">{allTags.map((x) => <option key={x} value={x} />)}</datalist>
                <button type="submit" className="btn btn-small" disabled={!tagInput.trim()}>{t.addTag}</button>
              </form>
              {(() => {
                const theirs = [...new Set(chosen.flatMap((q) => q.tags))];
                return theirs.length ? (
                  <select aria-label={t.removeTag} value="" onChange={(e) => e.target.value && void run(() => api.bulkQuestions({ ids: chosen.map((q) => q.id), removeTags: [e.target.value] }))}>
                    <option value="">{t.removeTag} …</option>
                    {theirs.map((x) => <option key={x} value={x}>{x}</option>)}
                  </select>
                ) : null;
              })()}
              <button type="button" className="btn btn-small" onClick={() => void run(() => api.bulkQuestions({ ids: chosen.map((q) => q.id), status: 'ready' }))}>{t.markReady}</button>
              <button type="button" className="btn btn-small" onClick={() => void run(() => api.bulkQuestions({ ids: chosen.map((q) => q.id), status: 'draft' }))}>{t.markDraft}</button>
              <button type="button" className="btn btn-small btn-quiet" onClick={() => {
                if (!confirm(f(t.confirmDeleteQuestions, { n: chosen.length }))) return;
                void run(async () => {
                  const failed: string[] = [];
                  for (const q of chosen) await api.deleteQuestion(q.id).catch(() => failed.push(q.content.name));
                  setSelected(new Set());
                  if (failed.length) throw new Error(`${failed.join(', ')}: ${t.inQuizAlready.toLowerCase()}`);
                });
              }}>{t.deleteQuestions}</button>
            </>
          )}
        </div>

        {questions === null ? <p className="help">{t.loading}</p> : shown.length === 0 ? <p className="empty">{t.noQuestions}</p> : (
          <ul className="bank-list">
            {shown.map((q) => {
              const meta = isAuthored(q.content.qtype) ? TYPE_META[q.content.qtype] : null;
              const already = inQuiz?.has(q.id);
              const text = htmlToText(q.content.text);
              return (
                <li key={q.id} className={`bank-row ${selected.has(q.id) ? 'on' : ''}`}>
                  <input type="checkbox" aria-label={q.content.name} checked={selected.has(q.id)} disabled={mode === 'pick' && already} onChange={() => toggle(q.id)} />
                  <span className="outline-num" data-ink={meta?.ink ?? 'info'} aria-hidden="true">{isInfoOnly(q.content) ? 'i' : meta?.key ?? '·'}</span>
                  <div className="bank-row-main">
                    <div className="bank-row-title">
                      {mode === 'manage' && onOpen
                        ? <button type="button" className="link-btn" onClick={() => onOpen(q)}>{q.content.name}</button>
                        : <strong>{q.content.name}</strong>}
                      {q.idnumber && <span className="chip mono">{q.idnumber}</span>}
                      {q.status === 'draft' && <span className="chip draft">{t.statusDraft}</span>}
                      {q.tags.map((x) => <span key={x} className="chip">{x}</span>)}
                    </div>
                    {text && text !== q.content.name && <p className="bank-row-text">{text}</p>}
                    <p className="bank-row-meta">
                      {meta ? t[meta.label] : q.content.qtype} · {catName(q.categoryId)} · {f(t.versionN, { n: q.version })} ·{' '}
                      {already ? t.inQuizAlready : q.usedIn.length === 0 ? t.unused : q.usedIn.length === 1 ? f(t.usedInOne, { title: q.usedIn[0].title }) : (
                        <span title={q.usedIn.map((u) => u.title).join(', ')}>{f(t.usedIn, { n: q.usedIn.length })}</span>
                      )}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

const MAX_MB = 20;

/** Moodle XML into this bank: what would happen first (nothing is written), then the import itself. */
function ImportDialog({ file, bankId, bankName, into, onClose, onDone }: {
  file: File; bankId: string; bankName: string; into?: Category; onClose: () => void; onDone: () => void;
}) {
  const { t, f } = useI18n();
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (file.size > MAX_MB * 1024 * 1024) { setError(f(t.importFileTooBig, { mb: MAX_MB })); return; }
    api.importXml(bankId, file, { dryRun: true, into: into?.id }).then(setReport).catch((e) => setError((e as Error).message));
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [file, bankId, into?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async () => {
    setBusy(true);
    try {
      const done = await api.importXml(bankId, file, { dryRun: false, into: into?.id });
      setReport(done);
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const typeName = (q: string) => (isAuthored(q) ? t[TYPE_META[q].label] : q);

  return (
    <div className="dialog-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="dialog export-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title">
        <header className="export-head">
          <h2 id="import-title">{f(t.importTitle, { file: file.name })}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t.close} autoFocus>✕</button>
        </header>
        <p className="help">{f(t.importIntoBank, { bank: bankName })}{into ? ` · ${f(t.importIntoHelp, { category: into.name })}` : ''}</p>
        {!report && !error && <p role="status">{t.importReading}</p>}
        {error && <p className="error" role="alert">{f(t.error, { message: error })}</p>}
        {report && (
          <>
            {!report.dryRun && <p className="import-done" role="status">{f(t.importDone, { n: report.questions })}</p>}
            {report.dryRun && (report.questions === 0
              ? <p>{t.importNothing}</p>
              : (
                <div>
                  <p><strong>{f(t.importWillAdd, { n: report.questions })}</strong></p>
                  <ul className="export-list quiet">
                    {Object.entries(report.types).map(([q, n]) => <li key={q}>{typeName(q)}: {n}</li>)}
                  </ul>
                  {report.newCategories.length > 0 && <p className="help">{f(t.importNewCats, { list: report.newCategories.join(', ') })}</p>}
                </div>
              ))}
            {report.skipped.length > 0 && (
              <div className="export-fix">
                <h3>{t.importSkipped}</h3>
                <ul>{report.skipped.map((x, i) => <li key={i}><strong>{x.question}</strong>: {x.message}</li>)}</ul>
              </div>
            )}
            {report.changed.length > 0 && (
              <div className="export-changes">
                <h3>{t.importChanged}</h3>
                <ul className="export-list">{report.changed.map((x, i) => <li key={i}><strong>{x.question}</strong>: {x.message}</li>)}</ul>
              </div>
            )}
            <div className="export-actions">
              {report.dryRun && report.questions > 0 && (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run()}>{f(t.importConfirm, { n: report.questions })}</button>
              )}
              <button type="button" className="btn" onClick={onClose}>{t.close}</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
