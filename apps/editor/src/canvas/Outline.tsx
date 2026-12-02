import { useState, type KeyboardEvent } from 'react';
import { htmlToText, type LayoutItem } from '@quizby/schema';
import type { QuestionDraft } from '../api';
import { useI18n } from '../i18n';
import { Dice } from './Dice';
import { isAuthored, TYPE_META } from './types';

interface Props {
  items: LayoutItem[];
  /** question numbers as students see them (i for information) */
  labels: string[];
  questions: Record<string, QuestionDraft>;
  onMove: (from: number, to: number) => void;
  onGo: (index: number) => void;
}

/** The quiz at a glance: numbered questions with their pages. Drag to reorder, or Alt+↑/↓. */
export function Outline({ items, labels, questions, onMove, onGo }: Props) {
  const { t, f } = useI18n();
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  let page = 0;

  const onKey = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!e.altKey) return;
    const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : null;
    if (to === null || to < 0 || to >= items.length) return;
    e.preventDefault();
    onMove(i, to);
    // keep the keyboard on the moved question
    requestAnimationFrame(() => document.getElementById(`outline-${to}`)?.focus());
  };

  return (
    <nav className="outline" aria-label={t.outline}>
      <h2 className="label">{t.outline}</h2>
      <ol>
        {items.map((item, i) => {
          const startsPage = i === 0 || item.newPage;
          if (startsPage) page++;
          const draft = item.slot.kind === 'question' ? questions[item.slot.entryId] : undefined;
          const text = item.slot.kind === 'random' ? t.randomShort : draft ? htmlToText(draft.content.text).replace(/\[\[\d+\]\]|\{#\d+\}/g, '…') || draft.content.name : '';
          const type = draft?.content.qtype;
          return (
            <li key={item.slot.id}
              className={`${drag === i ? 'dragging' : ''} ${over === i && drag !== null && drag !== i ? (drag < i ? 'drop-after' : 'drop-before') : ''}`}
              draggable
              onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }}
              onDragOver={(e) => { e.preventDefault(); setOver(i); }}
              onDragLeave={() => setOver((o) => (o === i ? null : o))}
              onDrop={(e) => { e.preventDefault(); if (drag !== null) onMove(drag, i); setDrag(null); setOver(null); }}
              onDragEnd={() => { setDrag(null); setOver(null); }}>
              {item.section && item.section.heading.trim() && <span className="outline-section">{item.section.heading}</span>}
              {startsPage && <span className="outline-page label">{f(t.pageN, { n: page })}</span>}
              <button type="button" id={`outline-${i}`} className="outline-item" onClick={() => onGo(i)} onKeyDown={onKey(i)}
                aria-describedby="outline-help">
                <span className="outline-num" data-ink={item.slot.kind === 'random' ? 'arrange' : type && isAuthored(type) ? TYPE_META[type].ink : 'info'}>{labels[i]}</span>
                <span className="outline-text">{item.slot.kind === 'random' && <Dice className="outline-dice" />}{text || f(t.questionN, { n: i + 1 })}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {items.length > 1 && <p id="outline-help" className="help">{t.outlineHelp}</p>}
    </nav>
  );
}
