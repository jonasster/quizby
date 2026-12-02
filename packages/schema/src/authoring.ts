import { nearestMoodleFraction } from './grades';
import { newId } from './ids';
import type { QuestionContent } from './questions';
import { QuestionContent as QuestionSchema } from './questions';
import type { QuizDoc, Slot } from './quiz';

/**
 * Helpers the editor uses to write questions and arrange the quiz. Kept here, next to the schema,
 * so the server tests and the editor build questions the same way.
 */

// ---------- text ----------

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c]);
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
/** A fenced code block: a line of ``` (a language name after it is dropped), the code, a line of ```. */
const FENCE = /(?:^|\n)```[^\n`]*\n([\s\S]*?)\n```(?=\n|$)/;

/**
 * Plain text as Moodle HTML: paragraphs from blank lines, line breaks from single newlines, `code` in a line as
 * <code>, and fenced ``` blocks as <pre><code>. Equations (\( \), \[ \]) stay as written, for Moodle's MathJax filter.
 */
export function textToHtml(text: string): string {
  const t = text.replace(/\r\n?/g, '\n').trim();
  if (!t) return '';
  const parts = t.split(new RegExp(FENCE.source));
  return parts.map((part, i) => {
    if (i % 2 === 1) return `<pre><code>${esc(part)}</code></pre>`;
    const p = part.trim();
    if (!p) return '';
    return p.split(/\n{2,}/).map((para) => `<p>${esc(para).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>')}</p>`).join('');
  }).join('');
}

/** HTML back to the plain text the editor shows. Lossless for anything textToHtml wrote. */
export function htmlToText(html: string): string {
  const parts = html.split(/<pre[^>]*>\s*(?:<code[^>]*>)?([\s\S]*?)(?:<\/code>)?\s*<\/pre>/i);
  return parts.map((part, i) => (i % 2 === 1
    ? `\`\`\`\n${unesc(part.replace(/<[^>]*>/g, ''))}\n\`\`\``
    : unesc(part
      .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
      .replace(/<[^>]*>/g, '')).trim()))
    .filter((s) => s !== '')
    .join('\n\n');
}

/** A question name from its text, as Moodle needs one: the first words, at most 60 characters. */
export function nameFromText(html: string, fallback: string): string {
  const t = htmlToText(html).replace(/\s+/g, ' ').trim();
  if (!t) return fallback;
  if (t.length <= 60) return t;
  const cut = t.slice(0, 60);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 30 ? cut.lastIndexOf(' ') : 60)} …`;
}

// ---------- new questions ----------

/** The types the editor writes, in the order the add bar offers them. */
export const AUTHORED_TYPES = ['multichoice', 'truefalse', 'shortanswer', 'numerical', 'calculated', 'calculatedsimple', 'calculatedmulti', 'match', 'randomsamatch', 'gapselect', 'ddwtos', 'ordering', 'multianswer', 'ddimageortext', 'ddmarker', 'essay', 'description'] as const;
export type AuthoredType = (typeof AUTHORED_TYPES)[number];

export function newQuestion(qtype: AuthoredType, name: string): QuestionContent {
  const base = { qtype, name, text: '' };
  switch (qtype) {
    case 'truefalse': return QuestionSchema.parse({ ...base, correct: true });
    case 'shortanswer': return QuestionSchema.parse({ ...base, answers: [{ id: newId(), text: '', fraction: 1 }] });
    case 'numerical': return QuestionSchema.parse({ ...base, answers: [{ id: newId(), value: '', tolerance: 0, fraction: 1 }] });
    // calculated: one formula answer; the teacher adds wildcards (the editor finds them in the formula)
    case 'calculated': case 'calculatedsimple': return QuestionSchema.parse({ ...base, answers: [{ id: newId(), formula: '', fraction: 1 }] });
    case 'calculatedmulti': return QuestionSchema.parse({ ...base, choices: [0, 1, 2].map((i) => ({ id: newId(), text: '', fraction: i === 0 ? 1 : 0 })) });
    case 'match': return QuestionSchema.parse({ ...base, pairs: [0, 1, 2].map(() => ({ id: newId(), text: '', answer: '' })) });
    case 'randomsamatch': return QuestionSchema.parse({ ...base, choose: 3 });
    // gaps: written by selecting words in the text (the editor makes [[n]] and the choices)
    case 'gapselect': return QuestionSchema.parse({ ...base, choices: [{ id: newId(), text: '', group: 1 }] });
    case 'ddwtos': return QuestionSchema.parse({ ...base, choices: [{ id: newId(), text: '', group: 1 }] });
    case 'ordering': return QuestionSchema.parse({ ...base, items: [0, 1, 2].map(() => ({ id: newId(), text: '' })) });
    // Cloze: parts are made by selecting text; it starts with none in the text
    case 'multianswer': return QuestionSchema.parse({ ...base, parts: [{ id: newId(), kind: 'shortanswer', answers: [{ id: newId(), text: '', fraction: 1 }] }] });
    case 'ddimageortext': return QuestionSchema.parse({ ...base, drags: [{ id: newId(), label: '', group: 1 }] });
    case 'ddmarker': return QuestionSchema.parse({ ...base, markers: [{ id: newId(), label: '' }] });
    case 'essay': return QuestionSchema.parse(base);
    case 'description': return QuestionSchema.parse(base);
    default: return QuestionSchema.parse({ ...base, choices: [0, 1, 2].map((i) => ({ id: newId(), text: '', fraction: i === 0 ? 1 : 0 })) });
  }
}

/**
 * Weights for "several right answers": each right one gets an equal share Moodle accepts,
 * wrong ones keep their own (zero or a penalty).
 */
export function splitRightAnswers<T extends { fraction: number }>(choices: T[], right: boolean[]): T[] {
  const n = right.filter(Boolean).length;
  const share = n ? nearestMoodleFraction(1 / n) : 0;
  return choices.map((c, i) => ({ ...c, fraction: right[i] ? share : Math.min(c.fraction, 0) }));
}

// ---------- quiz layout ----------

export interface SectionInfo { id: string; heading: string; shuffle: boolean }

/**
 * The quiz as one ordered list. `newPage` marks a slot that starts a new page; `section` marks the first slot of a
 * section (the very first slot always carries the first section). A section always starts a new page, as in Moodle.
 */
export interface LayoutItem { slot: Slot; newPage: boolean; section?: SectionInfo }

export function slotList(doc: QuizDoc): LayoutItem[] {
  const out: LayoutItem[] = [];
  for (const section of doc.sections) {
    let firstInSection = true;
    for (const page of section.pages) {
      page.slots.forEach((slot, i) => {
        const item: LayoutItem = { slot, newPage: i === 0 && out.length > 0 };
        if (firstInSection) item.section = { id: section.id, heading: section.heading, shuffle: section.shuffle };
        firstInSection = false;
        out.push(item);
      });
    }
  }
  return out;
}

/** The first section's heading and settings, even when the quiz has no slots yet. */
export const firstSection = (doc: QuizDoc): SectionInfo => {
  const s = doc.sections[0];
  return { id: s.id, heading: s.heading, shuffle: s.shuffle };
};

/** Writes the list back as sections and pages. Page ids are kept where the count lines up, so saves stay small. */
export function withSlotList(doc: QuizDoc, items: LayoutItem[]): QuizDoc {
  const sections: QuizDoc['sections'] = [];
  items.forEach((item, i) => {
    let sec = item.section ?? (i === 0 ? firstSection(doc) : undefined);
    // a question added above the first one: the old first one still carries the first section, which is already open
    if (i > 0 && sec && sections.some((x) => x.id === sec!.id)) sec = undefined;
    if (sec) sections.push({ id: sec.id, heading: sec.heading, shuffle: sec.shuffle, pages: [] });
    const current = sections[sections.length - 1];
    if (sec || item.newPage || !current.pages.length) current.pages.push({ id: newId(), slots: [] });
    current.pages[current.pages.length - 1].slots.push(item.slot);
  });
  if (!sections.length) sections.push({ ...doc.sections[0], pages: [{ id: doc.sections[0].pages[0]?.id ?? newId(), slots: [] }] });
  const oldPages = doc.sections.flatMap((s) => s.pages);
  sections.flatMap((s) => s.pages).forEach((p, i) => { if (oldPages[i]) p.id = oldPages[i].id; });
  return { ...doc, sections };
}

/** Moving a slot that starts a section moves the section start to the slot that now comes first. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list;
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
}

/**
 * After reordering, a section marker belongs to a position, not to the question that happened to carry it:
 * markers stay where they were in the list, so moving a question never moves a section heading with it.
 */
export function keepSectionsInPlace(before: LayoutItem[], after: LayoutItem[]): LayoutItem[] {
  const marks = before.map((it) => it.section);
  return after.map((it, i) => {
    const { section: _drop, ...rest } = it;
    return marks[i] ? { ...rest, section: marks[i], newPage: i > 0 } : rest;
  });
}

/** Reorder the quiz: the question moves, section headings and page breaks at the section starts stay put. */
export const moveSlot = (list: LayoutItem[], from: number, to: number) => keepSectionsInPlace(list, moveItem(list, from, to));

/** Take a slot out; if it started a section, the next slot starts that section instead. */
export function removeSlot(list: LayoutItem[], index: number): LayoutItem[] {
  const gone = list[index];
  return list.filter((_, j) => j !== index).map((it, j) =>
    j === index ? { ...it, newPage: it.newPage || gone.newPage || !!gone.section, section: it.section ?? gone.section } : it);
}
