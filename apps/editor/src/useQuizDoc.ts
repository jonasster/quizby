import { useCallback, useEffect, useRef, useState } from 'react';
import type { QuizDoc } from '@quizby/schema';
import { api, ApiError, type QuestionDraft } from './api';

export type SaveState = 'saved' | 'saving' | 'failed' | 'conflict';

/** Everything the editor changes, as one value: undo and redo step through these. */
export interface Snapshot { doc: QuizDoc; title: string; questions: Record<string, QuestionDraft> }

const SAVE_DELAY = 700;
const HISTORY = 100;
/** Changes with the same key this close together are one undo step (typing a word, not each letter). */
const COALESCE_MS = 1200;

/**
 * The quiz being edited, with its questions: autosave a moment after each change, undo and redo across
 * every change, and a clear stop when the server has a newer revision (another tab or person saved first).
 * Questions save before the quiz, so the quiz never points at a question the server doesn't have yet.
 */
export function useQuizDoc(id: string, initial: Snapshot & { revision: number }) {
  const [current, setCurrent] = useState<Snapshot>({ doc: initial.doc, title: initial.title, questions: initial.questions });
  const [state, setState] = useState<SaveState>('saved');
  const [error, setError] = useState<string | null>(null);
  const revision = useRef(initial.revision);
  const past = useRef<Snapshot[]>([]);
  const future = useRef<Snapshot[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<Snapshot | null>(null);
  /** what the server has: question JSON by id, and the quiz as last saved */
  const savedQuestions = useRef(new Map(Object.entries(initial.questions).map(([k, v]) => [k, JSON.stringify(v)])));
  const savedQuiz = useRef(JSON.stringify({ doc: initial.doc, title: initial.title }));
  const chain = useRef<Promise<void>>(Promise.resolve());
  const lastKey = useRef<{ key: string; at: number } | null>(null);
  const [, bump] = useState(0);

  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    const snap = pending.current;
    if (!snap) return;
    pending.current = null;
    setState('saving');
    try {
      for (const [qid, draft] of Object.entries(snap.questions)) {
        const json = JSON.stringify(draft);
        const had = savedQuestions.current.get(qid);
        if (had === json) continue;
        if (had === undefined) await api.createQuestion(qid, draft);
        else await api.saveQuestion(qid, draft);
        savedQuestions.current.set(qid, json);
      }
      const quizJson = JSON.stringify({ doc: snap.doc, title: snap.title });
      if (quizJson !== savedQuiz.current) {
        const r = await api.saveQuiz(id, revision.current, snap.doc, snap.title);
        revision.current = r.revision;
        savedQuiz.current = quizJson;
      }
      setError(null);
      setState(pending.current ? 'saving' : 'saved');
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.message.includes('changed somewhere else')) { setState('conflict'); return; }
      pending.current = pending.current ?? snap;
      setError((e as Error).message);
      setState('failed');
    }
  }, [id]);

  /** Saves now, after any save already under way. Resolves when the server has everything. */
  const flush = useCallback(() => {
    chain.current = chain.current.then(save);
    return chain.current;
  }, [save]);

  const schedule = useCallback((snap: Snapshot) => {
    pending.current = snap;
    setState((s) => (s === 'conflict' ? s : 'saving'));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY);
  }, [flush]);

  // The latest snapshot in a ref, so history changes happen once per action (not inside state updaters).
  const cur = useRef<Snapshot>(current);
  const show = useCallback((snap: Snapshot) => {
    cur.current = snap;
    setCurrent(snap);
    schedule(snap);
    bump((n) => n + 1);
  }, [schedule]);

  /**
   * Change the quiz. Each call is one undo step, except calls with the same `coalesce` key in quick
   * succession (typing in one field), which merge into one.
   */
  const update = useCallback((next: Partial<Snapshot> | ((s: Snapshot) => Partial<Snapshot>), coalesce?: string) => {
    const patch = typeof next === 'function' ? next(cur.current) : next;
    const now = Date.now();
    const merge = coalesce && lastKey.current?.key === coalesce && now - lastKey.current.at < COALESCE_MS && past.current.length > 0;
    if (!merge) past.current = [...past.current.slice(-HISTORY + 1), cur.current];
    lastKey.current = coalesce ? { key: coalesce, at: now } : null;
    future.current = [];
    show({ ...cur.current, ...patch });
  }, [show]);

  const undo = useCallback(() => {
    const before = past.current.pop();
    if (!before) return;
    lastKey.current = null;
    future.current.push(cur.current);
    show(before);
  }, [show]);

  const redo = useCallback(() => {
    const after = future.current.pop();
    if (!after) return;
    lastKey.current = null;
    past.current.push(cur.current);
    show(after);
  }, [show]);

  // Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z (or Ctrl+Y). Inside a text field the browser's own undo comes first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, [contenteditable="true"]')) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((key === 'z' && e.shiftKey) || key === 'y') { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  // Save before leaving; warn while a save is still pending.
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (pending.current) { void flush(); e.preventDefault(); }
    };
    window.addEventListener('beforeunload', onLeave);
    return () => { window.removeEventListener('beforeunload', onLeave); void flush(); };
  }, [flush]);

  /** Questions picked from a bank already exist on the server: remember them, so they're not created again. */
  const markSaved = useCallback((qid: string, draft: QuestionDraft) => {
    savedQuestions.current.set(qid, JSON.stringify(draft));
  }, []);

  return {
    ...current, update, undo, redo, state, error, retry: flush, flush, markSaved,
    canUndo: past.current.length > 0, canRedo: future.current.length > 0,
  };
}
