// Reads Moodle XML (a question bank export) into Quizby's questions, with a report of everything that was
// changed or left out on the way. Runs on Node and Workers. The file is untrusted: size is checked by the caller,
// DOCTYPE and entity declarations are refused (Moodle never writes them), and nothing in it is executed.

import { XMLParser } from 'fast-xml-parser';
import { htmlToText, isMoodleFraction, nearestMoodleFraction, newId, ORDERING_GRADING, parseCloze, QuestionContent, textToHtml, type QuestionContent as Content, parseZoneCoords } from '@quizby/schema';

export interface ImportedFile { name: string; data: Uint8Array }
export interface ImportedQuestion {
  /** category path from the file, below the course's top (e.g. ["Week 3", "Cells"]); [] when none */
  path: string[];
  idnumber: string | null;
  tags: string[];
  content: Content;
  /** files the question text shows, by the name its HTML uses after @@PLUGINFILE@@/ */
  files: ImportedFile[];
}
export interface ImportNote { question: string; qtype: string; message: string }
export interface ImportResult {
  questions: ImportedQuestion[];
  /** every category path the file names, in order, including empty ones */
  categories: string[][];
  /** questions Quizby can't take yet, with why */
  skipped: ImportNote[];
  /** questions that came in, but not exactly as they were */
  changed: ImportNote[];
}

export class ImportError extends Error {}

const LISTS = new Set(['question', 'answer', 'subquestion', 'file', 'tag', 'hint', 'unit', 'drag', 'drop', 'selectoption', 'dragbox', 'dataset_definition', 'dataset_item']);
const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text',
  parseTagValue: false, parseAttributeValue: false, trimValues: false,
  isArray: (name) => LISTS.has(name),
});

/** Types Quizby can't take yet, by Moodle's name, with what to call them in the report. */
const NOT_YET: Record<string, string> = {};

type Node = Record<string, unknown>;
const str = (v: unknown): string => {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && '#text' in (v as Node)) return String((v as Node)['#text']);
  return '';
};
/** The <text> of an element like <questiontext format="html"><text>…</text></questiontext>. */
const textOf = (v: unknown): string => (v && typeof v === 'object' ? str((v as Node).text) : str(v));
const formatOf = (v: unknown): string => (v && typeof v === 'object' ? String((v as Node)['@_format'] ?? 'html') : 'html');
const flag = (v: unknown, dflt = false) => {
  if (v === undefined) return dflt;
  const s = str(v).trim().toLowerCase();
  return s === '' || s === '1' || s === 'true'; // <shownumcorrect/> is an empty element that means yes
};
const numOf = (v: unknown, dflt: number) => {
  const n = Number(str(v).trim());
  return Number.isFinite(n) && str(v).trim() !== '' ? n : dflt;
};

function base64(s: string): Uint8Array {
  const bin = atob(s.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Category paths as Moodle writes them: "$course$/top/Week 3/Cells" → ["Week 3", "Cells"]. */
export function categoryPath(raw: string): string[] {
  const parts = raw.split(/(?<!\/)\/(?!\/)/).map((p) => p.replace(/\/\//g, '/').trim()).filter(Boolean);
  if (parts[0] && /^\$[a-z0-9]+\$$/.test(parts[0])) parts.shift();
  if (parts[0] === 'top') parts.shift();
  return parts;
}

export function parseMoodleXml(xml: string): ImportResult {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new ImportError('The file declares a DOCTYPE or entities, which Moodle XML never does.');
  let doc: Node;
  try {
    doc = parser.parse(xml) as Node;
  } catch (e) {
    throw new ImportError(`This is not readable XML: ${(e as Error).message}`);
  }
  const quiz = doc.quiz as Node | undefined;
  if (!quiz || typeof quiz !== 'object') throw new ImportError('This is not Moodle XML: there is no <quiz> element.');
  const items = (quiz.question as Node[] | undefined) ?? [];

  const result: ImportResult = { questions: [], categories: [], skipped: [], changed: [] };
  let path: string[] = [];
  for (const q of items) {
    const qtype = String(q['@_type'] ?? '');
    if (qtype === 'category') {
      path = categoryPath(textOf(q.category));
      if (!result.categories.some((c) => c.join('/') === path.join('/'))) result.categories.push(path);
      continue;
    }
    const name = textOf(q.name).trim() || '(no name)';
    const note = (list: ImportNote[], message: string) => list.push({ question: name, qtype, message });
    if (NOT_YET[qtype]) { note(result.skipped, `${NOT_YET[qtype]} questions come in a later version of Quizby.`); continue; }
    try {
      const made = readQuestion(q, qtype, name, (m) => note(result.changed, m));
      if (!made) { note(result.skipped, `Quizby doesn't know the question type “${qtype}”.`); continue; }
      const parsed = QuestionContent.safeParse(made.content);
      if (!parsed.success) { note(result.skipped, `It doesn't fit: ${parsed.error.issues[0]?.message ?? 'invalid'}.`); continue; }
      result.questions.push({
        path, idnumber: str(q.idnumber).trim() || null,
        tags: (((q.tags as Node | undefined)?.tag as Node[] | undefined) ?? []).map((t) => textOf(t).trim()).filter(Boolean),
        content: parsed.data, files: made.files,
      });
    } catch (e) {
      note(result.skipped, (e as Error).message);
    }
  }
  return result;
}

/**
 * One question. HTML fields keep their HTML; plain-text formats become paragraphs. Files in the question text come
 * along; files anywhere else are dropped from the HTML (Quizby's export only carries question-text files so far).
 */
function readQuestion(q: Node, qtype: string, name: string, change: (m: string) => void): { content: unknown; files: ImportedFile[] } | null {
  const files: ImportedFile[] = [];
  const html = (v: unknown, field: string, keepFiles = false): string => {
    let t = textOf(v);
    const fmt = formatOf(v);
    if (fmt === 'markdown') change(`${field} was in Markdown; it came in as plain text.`);
    if (fmt !== 'html') t = textToHtml(t);
    const fileNodes = (v && typeof v === 'object' ? ((v as Node).file as Node[] | undefined) : undefined) ?? [];
    if (keepFiles) {
      for (const f of fileNodes) {
        const fname = String(f['@_name'] ?? '');
        if (!fname || String(f['@_encoding'] ?? 'base64') !== 'base64') continue;
        files.push({ name: fname, data: base64(str(f)) });
      }
    } else if (/@@PLUGINFILE@@/.test(t)) {
      t = t.replace(/<img[^>]*@@PLUGINFILE@@[^>]*>/gi, '').replace(/<a[^>]*@@PLUGINFILE@@[^>]*>(.*?)<\/a>/gi, '$1');
      change(`A file in the ${field} was left out (Quizby carries files in the question text only, so far).`);
    }
    return t;
  };
  const fraction = (raw: unknown, what: string) => {
    const pct = numOf(raw, 0);
    const f = pct / 100;
    if (isMoodleFraction(f)) return nearestMoodleFraction(f);
    const near = nearestMoodleFraction(f);
    change(`${what} was worth ${pct} %, which Moodle doesn't accept; it is now ${Math.round(near * 100000) / 1000} %.`);
    return near;
  };
  const answers = ((q.answer as Node[] | undefined) ?? []);
  const fb = (a: Node) => html(a.feedback, 'answer feedback');
  const common = {
    name,
    text: html(q.questiontext, 'question text', true),
    generalFeedback: html(q.generalfeedback, 'general feedback'),
    defaultMark: numOf(q.defaultgrade, 1),
    hints: ((q.hint as Node[] | undefined) ?? []).map((h) => html(h, 'hint')).filter((h) => h.replace(/<[^>]*>/g, '').trim()),
    textFiles: [] as { mediaId: string; filename: string }[],
  };
  const combined = { correctFeedback: html(q.correctfeedback, 'feedback'), partialFeedback: html(q.partiallycorrectfeedback, 'feedback'), incorrectFeedback: html(q.incorrectfeedback, 'feedback') };
  const penalty = numOf(q.penalty, 0.3333333);

  /** Units as numerical questions keep them (also the calculated types'). */
  const readUnits = () => {
    const units = (((q.units as Node | undefined)?.unit as Node[] | undefined) ?? []).map((u) => ({ id: newId(), name: str(u.unit_name).trim(), multiplier: numOf(u.multiplier, 1) }));
    const showunits = numOf(q.showunits, units.length ? 0 : 3);
    const grading = numOf(q.unitgradingtype, 0);
    const unitMode = !units.length || showunits === 3 ? 'none' : grading === 0 ? 'optional' : 'required';
    if (grading === 2) change('Its unit penalty was a fraction of the whole question; Quizby takes it as a fraction of the answer’s mark.');
    // units Moodle doesn't use (no unit field) have no say in grading; Quizby doesn't keep them
    return {
      unitMode, units: unitMode === 'none' ? [] : units, unitPenalty: numOf(q.unitpenalty, 0.1),
      unitDisplay: showunits === 1 ? 'radio' : showunits === 2 ? 'select' : 'input', unitsLeft: flag(q.unitsleft),
    };
  };
  /** The wildcards: Moodle's dataset definitions, each with its values in order. Shared ones become the question's own. */
  const readWildcards = () => ((((q.dataset_definitions as Node | undefined)?.dataset_definition as Node[] | undefined) ?? []).map((d) => {
    const wname = textOf(d.name).trim();
    if (textOf(d.status).trim() === 'shared') change(`The wildcard {${wname}} was shared with other questions in its category; in Quizby it belongs to this question only.`);
    const items = (((d.dataset_items as Node | undefined)?.dataset_item as Node[] | undefined) ?? [])
      .map((it) => ({ n: numOf(it.number, 0), v: str(it.value).trim() }))
      .sort((a, b) => a.n - b.n);
    const dist = textOf(d.distribution).trim();
    return {
      id: newId(), name: wname, min: numOf(textOf(d.minimum), 1), max: numOf(textOf(d.maximum), 10), decimals: Math.min(10, Math.max(0, numOf(textOf(d.decimals), 1))),
      distribution: dist === 'loguniform' ? 'loguniform' : 'uniform', values: items.map((i) => i.v).slice(0, 100),
    };
  }));
  const calcFormat = (a: Node) => {
    const type = str(a.tolerancetype).trim();
    return {
      tolerance: Math.abs(numOf(a.tolerance, 0.01)),
      toleranceType: type === '2' || type === 'nominal' ? 'nominal' : type === '3' || type === 'geometric' ? 'geometric' : 'relative',
      format: str(a.correctanswerformat).trim() === '2' ? 'significant' : 'decimals',
      length: Math.min(9, Math.max(0, numOf(a.correctanswerlength, 2))),
    };
  };
  if (str(q.synchronize).trim() === '1') change('Its values were in step with other questions of its category; in Quizby its values are its own.');

  switch (qtype) {
    case 'calculated':
    case 'calculatedsimple':
      return { files, content: {
        qtype, ...common, penalty,
        answers: answers.map((a, i) => ({ id: newId(), formula: textOf(a).trim(), fraction: Math.max(0, fraction(a['@_fraction'], `Answer ${i + 1}`)), feedback: fb(a), ...calcFormat(a) })),
        ...readUnits(), wildcards: readWildcards(),
      } };
    case 'calculatedmulti':
      return { files, content: {
        qtype, ...common, ...combined, penalty,
        single: flag(q.single, true), shuffle: flag(q.shuffleanswers, true),
        numbering: ['abc', 'ABCD', '123', 'iii', 'IIII', 'none'].includes(str(q.answernumbering)) ? str(q.answernumbering) : 'abc',
        choices: answers.map((a, i) => {
          // Quizby keeps these choices as plain text, as Moodle writes them by default
          let text = textOf(a);
          if (formatOf(a) === 'html' && /<[^>]+>/.test(text)) {
            text = htmlToText(text);
            change(`Choice ${i + 1} had formatting, which was taken out.`);
          }
          const { format, length } = calcFormat(a);
          return { id: newId(), text: text.trim(), fraction: fraction(a['@_fraction'], `Choice ${i + 1}`), feedback: fb(a), format, length };
        }),
        wildcards: readWildcards(),
      } };
    case 'multichoice':
      return { files, content: {
        qtype, ...common, ...combined, penalty,
        single: flag(q.single, true), shuffle: flag(q.shuffleanswers, true),
        numbering: ['abc', 'ABCD', '123', 'iii', 'IIII', 'none'].includes(str(q.answernumbering)) ? str(q.answernumbering) : 'abc',
        choices: answers.map((a, i) => ({ id: newId(), text: html(a, `answer ${i + 1}`), fraction: fraction(a['@_fraction'], `Answer ${i + 1}`), feedback: fb(a) })),
      } };
    case 'truefalse': {
      const yes = answers.find((a) => textOf(a).trim().toLowerCase() === 'true');
      const no = answers.find((a) => textOf(a).trim().toLowerCase() === 'false');
      return { files, content: {
        qtype, ...common, correct: numOf(yes?.['@_fraction'], 0) >= numOf(no?.['@_fraction'], 0),
        feedbackTrue: yes ? fb(yes) : '', feedbackFalse: no ? fb(no) : '',
      } };
    }
    case 'shortanswer':
      return { files, content: {
        qtype, ...common, penalty, caseSensitive: flag(q.usecase),
        answers: answers.map((a, i) => ({ id: newId(), text: textOf(a), fraction: Math.max(0, fraction(a['@_fraction'], `Answer ${i + 1}`)), feedback: fb(a) })),
      } };
    case 'numerical':
      return { files, content: {
        qtype, ...common, penalty,
        answers: answers.map((a, i) => ({ id: newId(), value: textOf(a).trim(), tolerance: Math.abs(numOf(a.tolerance, 0)), fraction: Math.max(0, fraction(a['@_fraction'], `Answer ${i + 1}`)), feedback: fb(a) })),
        ...readUnits(),
      } };
    case 'matching':
      return { files, content: {
        qtype: 'match', ...common, ...combined, penalty, shuffle: flag(q.shuffleanswers, true), showNumCorrect: q.shownumcorrect !== undefined,
        pairs: ((q.subquestion as Node[] | undefined) ?? []).map((sq) => {
          const text = html(sq, 'matching item');
          return { id: newId(), text, answer: textOf(sq.answer).trim(), extra: !text.replace(/<[^>]*>/g, '').trim() };
        }),
      } };
    case 'randomsamatch':
      return { files, content: {
        qtype, ...common, ...combined, penalty, choose: Math.min(20, Math.max(2, numOf(q.choose, 3))), includeSubcategories: flag(q.subcats), showNumCorrect: q.shownumcorrect !== undefined,
      } };
    case 'essay': {
      const fmt = str(q.responseformat) || 'editor';
      return { files, content: {
        qtype, ...common,
        responseFormat: ['editor', 'editorfilepicker', 'plain', 'monospaced', 'noinline'].includes(fmt) ? fmt : 'editor',
        responseRequired: flag(q.responserequired, true),
        lines: Math.min(40, Math.max(5, numOf(q.responsefieldlines, 10))),
        minWords: numOf(q.minwordlimit, 0) || null, maxWords: numOf(q.maxwordlimit, 0) || null,
        attachments: Math.min(3, Math.max(-1, numOf(q.attachments, 0))), attachmentsRequired: Math.min(3, Math.max(0, numOf(q.attachmentsrequired, 0))),
        graderInfo: html(q.graderinfo, 'grader information'), template: html(q.responsetemplate, 'answer template'),
      } };
    }
    case 'description':
      return { files, content: { qtype, ...common, defaultMark: 0, hints: [] } };
    case 'gapselect':
    case 'ddwtos': {
      const tag = qtype === 'gapselect' ? 'selectoption' : 'dragbox';
      const choices = ((q[tag] as Node[] | undefined) ?? []).map((ch) => ({
        id: newId(), text: textOf(ch).trim(), group: Math.min(20, Math.max(1, numOf(ch.group, 1))),
        ...(qtype === 'ddwtos' ? { infinite: ch.infinite !== undefined } : {}),
      }));
      return { files, content: { qtype, ...common, ...combined, penalty, shuffle: flag(q.shuffleanswers, true), showNumCorrect: q.shownumcorrect !== undefined, choices } };
    }
    case 'ordering': {
      const word = (v: unknown, list: Record<string, string>, dflt: string) => {
        const raw = str(v).trim().toUpperCase();
        return list[raw] ?? (Object.values(list).includes(raw.toLowerCase()) ? raw.toLowerCase() : dflt);
      };
      const gradingRaw = str(q.gradingtype).trim().toUpperCase();
      const byNumber = ['ABSOLUTE_POSITION', 'RELATIVE_NEXT_EXCLUDE_LAST', 'RELATIVE_NEXT_INCLUDE_LAST', 'RELATIVE_ONE_PREVIOUS_AND_NEXT',
        'RELATIVE_ALL_PREVIOUS_AND_NEXT', 'LONGEST_ORDERED_SUBSET', 'LONGEST_CONTIGUOUS_SUBSET', 'RELATIVE_TO_CORRECT'];
      const grading = (ORDERING_GRADING as readonly string[]).includes(gradingRaw) ? gradingRaw
        : gradingRaw === '-1' ? 'ALL_OR_NOTHING' : byNumber[Number(gradingRaw)] ?? 'ABSOLUTE_POSITION';
      // the right order is by each answer's fraction (its position)
      const items = answers.map((a, i) => ({ a, i, pos: numOf(a['@_fraction'], i + 1) })).sort((x, y) => x.pos - y.pos || x.i - y.i)
        .map(({ a, i }) => ({ id: newId(), text: html(a, `item ${i + 1}`) }));
      return { files, content: {
        qtype, ...common, ...combined, penalty, items,
        layout: word(q.layouttype, { VERTICAL: 'vertical', HORIZONTAL: 'horizontal', '0': 'vertical', '1': 'horizontal' }, 'vertical'),
        select: word(q.selecttype, { ALL: 'all', RANDOM: 'random', CONTIGUOUS: 'contiguous', '0': 'all', '1': 'random', '2': 'contiguous' }, 'all'),
        selectCount: Math.max(2, numOf(q.selectcount, 2)), grading,
        showGrading: !['HIDE', '0'].includes(str(q.showgrading).trim().toUpperCase()),
        numbering: ['none', 'abc', 'ABCD', '123', 'iii', 'IIII'].includes(str(q.numberingstyle).trim()) ? str(q.numberingstyle).trim() : 'none',
        showNumCorrect: flag(q.shownumcorrect),
      } };
    }
    case 'cloze': {
      const { text, parts, unknown } = parseCloze(common.text);
      if (unknown.length) change(`Its text has Cloze parts Quizby doesn't know (${[...new Set(unknown)].join(', ')}); they stay in the text as they are.`);
      if (!parts.length) throw new Error('It has no Cloze parts Quizby can read.');
      return { files, content: { qtype: 'multianswer', ...common, text, penalty, parts, defaultMark: parts.reduce((sum, p) => sum + p.weight, 0) } };
    }
    case 'ddimageortext': {
      const bg = ((q.file as Node[] | undefined) ?? [])[0];
      if (!bg) throw new Error('Its background image is missing.');
      const bgName = String(bg['@_name'] ?? 'background.png');
      files.push({ name: bgName, data: base64(str(bg)) });
      const drags = ((q.drag as Node[] | undefined) ?? []).map((d) => ({ no: numOf(d.no, 0), id: newId(), label: textOf(d).trim(), group: numOf(d.draggroup, 1), infinite: d.infinite !== undefined }));
      if (drags.some((d) => !d.label)) throw new Error('A drag item is an image; Quizby takes text labels only, so far.');
      return { files, content: {
        qtype, ...common, ...combined, penalty, shuffle: q.shuffleanswers !== undefined,
        background: { mediaId: `file:${bgName}`, filename: bgName },
        drags: drags.map(({ no: _n, ...d }) => d),
        drops: ((q.drop as Node[] | undefined) ?? []).map((d) => ({
          id: newId(), x: numOf(d.xleft, 0), y: numOf(d.ytop, 0), label: textOf(d).trim(),
          dragId: drags.find((g) => g.no === numOf(d.choice, 0))?.id ?? '',
        })),
      } };
    }
    case 'ddmarker': {
      const bg = ((q.file as Node[] | undefined) ?? [])[0];
      if (!bg) throw new Error('Its background image is missing.');
      const bgName = String(bg['@_name'] ?? 'background.png');
      files.push({ name: bgName, data: base64(str(bg)) });
      const markers = ((q.drag as Node[] | undefined) ?? []).map((d) => ({
        no: numOf(d.no, 0), id: newId(), label: textOf(d).trim(), infinite: d.infinite !== undefined, count: Math.max(1, Math.min(20, numOf(d.noofdrags, 1))),
      }));
      const zones = ((q.drop as Node[] | undefined) ?? []).flatMap((d) => {
        const shape = parseZoneCoords(str(d.shape).trim(), str(d.coords));
        if (!shape) { change(`A drop zone's ${str(d.shape).trim() || 'shape'} (${str(d.coords).trim()}) isn't one Moodle can use, so it's left out.`); return []; }
        return [{ id: newId(), markerId: markers.find((m) => m.no === numOf(d.choice, 0))?.id ?? '', ...shape }];
      });
      return { files, content: {
        qtype, ...common, ...combined, penalty, shuffle: q.shuffleanswers !== undefined, showMisplaced: q.showmisplaced !== undefined,
        background: { mediaId: `file:${bgName}`, filename: bgName },
        markers: markers.map(({ no: _n, ...m }) => m),
        zones,
      } };
    }
    default:
      return null;
  }
}
