// Writes a Moodle quiz activity backup (.mbz) that Moodle 4.5 and 5.x restore as a complete quiz.
// The layout is the one Moodle 4.5 writes for a quiz whose questions live in the quiz's own context;
// pass 0 (spike/) showed it restores on 4.5 and 5.3, with the questions in the quiz's own bank.
// Runs on Node and on Cloudflare Workers (Web Crypto only).

import { clozeCode, flattenSlots, type ClozePart, type QuestionContent, type QuizDoc, type Slot, type Wildcard, zoneCoords } from '@quizby/schema';
import { ExportError, type ExportBundle, type ExportQuestion } from './bundle';
import { zip, type ZipEntry } from './zip';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const NULL = '$@NULL@$';
const dec7 = (n: number) => n.toFixed(7);
const dec5 = (n: number) => n.toFixed(5);
const head = '<?xml version="1.0" encoding="UTF-8"?>\n';
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha1 = async (d: Uint8Array) => hex(new Uint8Array(await crypto.subtle.digest('SHA-1', d as Uint8Array<ArrayBuffer>)));
const EMPTY_SHA1 = 'da39a3ee5e6b4b0d3255bfef95601890afd80709';

/** Moodle's review option bits: during, immediately after, later while open, after close. */
const reviewBits = (m: { during: boolean; immediately: boolean; later: boolean; afterClose: boolean }) =>
  (m.during ? 0x10000 : 0) | (m.immediately ? 0x1000 : 0) | (m.later ? 0x100 : 0) | (m.afterClose ? 0x10 : 0);

// Fixed ids for the one-activity backup. Restore maps every id to a new one; they only need to agree inside the file.
const ID = { quiz: 1, module: 1, context: 100, section: 1, topCat: 1, courseGradeItem: 1, quizGradeItem: 2, gradeCategory: 1, firstTag: 900_000_001 };

interface FileRow { id: number; component: string; area: string; itemid: number; filename: string | null; data: Uint8Array | null; mimetype: string | null; hash: string }

/** Numbers for everything that is a string id in Quizby. */
class Numbering {
  private maps = new Map<string, Map<string, number>>();
  get(kind: string, key: string, start = 1): number {
    let m = this.maps.get(kind);
    if (!m) this.maps.set(kind, (m = new Map()));
    let n = m.get(key);
    if (n === undefined) m.set(key, (n = start + m.size));
    return n;
  }
}

export async function buildMbz(bundle: ExportBundle, filename = 'quizby-quiz.mbz', now = Math.floor(Date.now() / 1000)): Promise<Uint8Array> {
  const { quiz } = bundle;
  const num = new Numbering();
  const catNum = (id: string) => num.get('cat', id, ID.topCat + 1);
  const qNum = (entryId: string) => num.get('question', entryId);
  // One id per tag name: a random slot's tag filter names tags by these ids, and restore maps them to Moodle's tags.
  // Moodle 5.x only records that mapping when the restored tag's id differs from the backup's (restore_stepslib
  // process_tag), and drops the filter without it. Ids from 1 up would match a new site's first tags, so they
  // start high instead.
  const tagNum = (name: string) => num.get('tag', name.trim().toLowerCase(), ID.firstTag);
  const byEntry = new Map(bundle.questions.map((q) => [q.entryId, q]));
  const knownCats = new Set(bundle.categories.map((c) => c.id));
  for (const q of bundle.questions) {
    if (!knownCats.has(q.categoryId)) throw new ExportError(`Question "${q.content.name}" is in a category that was not included.`);
  }
  bundle.categories.forEach((c) => catNum(c.id));
  bundle.questions.forEach((q) => qNum(q.entryId));
  const slots = flattenSlots(quiz);
  for (const { slot, number } of slots) {
    if (slot.kind === 'question' && !byEntry.has(slot.entryId)) throw new ExportError(`Slot ${number} points at a question that was not included.`);
    if (slot.kind === 'random') {
      if (!knownCats.has(slot.categoryId)) throw new ExportError(`Slot ${number} draws from a category that was not included.`);
      const known = new Set(bundle.questions.flatMap((q) => q.tags.map((t) => t.trim().toLowerCase())));
      const missing = slot.tags.filter((t) => !known.has(t.trim().toLowerCase()));
      if (missing.length) throw new ExportError(`Slot ${number} draws questions tagged ${missing.map((t) => `“${t}”`).join(', ')}, but no question has that tag.`);
    }
  }

  // Files: contents under files/<2>/<sha1>, rows in files.xml, plus a "." row per file area as Moodle writes.
  const files: FileRow[] = [];
  const addFile = async (component: string, area: string, itemid: number, mediaId: string, name: string) => {
    const f = bundle.files.get(mediaId);
    if (!f) throw new ExportError(`The file "${name}" is missing.`);
    files.push({ id: files.length + 1, component, area, itemid, filename: name, data: f.data, mimetype: f.mimetype, hash: await sha1(f.data) });
    if (!files.some((r) => r.filename === null && r.component === component && r.area === area && r.itemid === itemid)) {
      files.push({ id: files.length + 1, component, area, itemid, filename: null, data: null, mimetype: null, hash: EMPTY_SHA1 });
    }
  };
  for (const q of bundle.questions) {
    const n = qNum(q.entryId);
    for (const f of q.content.textFiles) await addFile('question', 'questiontext', n, f.mediaId, f.filename);
    if (q.content.qtype === 'ddimageortext' || q.content.qtype === 'ddmarker') {
      const bg = q.content.background;
      if (!bg) throw new ExportError(`"${q.content.name}" has no picture.`);
      await addFile(`qtype_${q.content.qtype}`, 'bgimage', n, bg.mediaId, bg.filename);
    }
  }

  const dir = `activities/quiz_${ID.module}`;
  const xml: Record<string, string> = {
    'moodle_backup.xml': moodleBackupXml(bundle.title, filename, now),
    'questions.xml': questionsXml(bundle, catNum, qNum, tagNum, now),
    [`${dir}/quiz.xml`]: quizXml(bundle, catNum, qNum, tagNum, now),
    [`${dir}/module.xml`]: moduleXml(now, quiz),
    [`${dir}/inforef.xml`]: `${head}<inforef>
  <grade_itemref>
    <grade_item>
      <id>${ID.quizGradeItem}</id>
    </grade_item>
  </grade_itemref>
  <question_categoryref>${[ID.topCat, ...bundle.categories.map((c) => catNum(c.id))].map((id) => `
    <question_category>
      <id>${id}</id>
    </question_category>`).join('')}
  </question_categoryref>
</inforef>`,
    [`${dir}/grades.xml`]: `${head}<activity_gradebook>
  <grade_items>${gradeItem(ID.quizGradeItem, bundle.title, quiz, false, now)}
  </grade_items>
  <grade_letters>
  </grade_letters>
</activity_gradebook>`,
    [`${dir}/roles.xml`]: `${head}<roles>\n  <role_overrides>\n  </role_overrides>\n  <role_assignments>\n  </role_assignments>\n</roles>`,
    [`${dir}/filters.xml`]: `${head}<filters>\n  <filter_actives>\n  </filter_actives>\n  <filter_configs>\n  </filter_configs>\n</filters>`,
    [`${dir}/calendar.xml`]: `${head}<events>\n</events>`,
    [`${dir}/competencies.xml`]: `${head}<course_module_competencies>\n  <competencies>\n  </competencies>\n</course_module_competencies>`,
    [`${dir}/grade_history.xml`]: `${head}<grade_history>\n  <grade_grades>\n  </grade_grades>\n</grade_history>`,
    'files.xml': filesXml(files, now),
    'gradebook.xml': gradebookXml(bundle.title, quiz, now),
    'completion.xml': `${head}<course_completion>\n</course_completion>`,
    'groups.xml': `${head}<groups>\n  <groupcustomfields>\n  </groupcustomfields>\n  <groupings>\n    <groupingcustomfields>\n    </groupingcustomfields>\n  </groupings>\n</groups>`,
    'outcomes.xml': `${head}<outcomes_definition>\n</outcomes_definition>`,
    'roles.xml': `${head}<roles_definition>\n</roles_definition>`,
    'scales.xml': `${head}<scales_definition>\n</scales_definition>`,
    'grade_history.xml': `${head}<grade_history>\n  <grade_grades>\n  </grade_grades>\n</grade_history>`,
  };
  const enc = new TextEncoder();
  const entries: ZipEntry[] = Object.entries(xml).map(([path, text]) => ({ path, data: enc.encode(text) }));
  const seen = new Set<string>();
  for (const f of files) {
    if (!f.data || seen.has(f.hash)) continue;
    seen.add(f.hash);
    entries.push({ path: `files/${f.hash.slice(0, 2)}/${f.hash}`, data: f.data });
  }
  const dirs = [...new Set(entries.flatMap((e) => {
    const parts = e.path.split('/').slice(0, -1);
    return parts.map((_, i) => parts.slice(0, i + 1).join('/') + '/');
  }))];
  const index = [`Moodle archive file index. Count: ${dirs.length + entries.length}`,
    ...dirs.map((d) => `${d}\td\t0\t?`),
    ...entries.map((e) => `${e.path}\tf\t${e.data.length}\t${now}`)].join('\n') + '\n';
  return zip([{ path: '.ARCHIVE_INDEX', data: enc.encode(index) }, ...entries], new Date(now * 1000));
}

// ---------- questions.xml ----------

function combined(id: number, tag: string, q: { correctFeedback: string; partialFeedback: string; incorrectFeedback: string }, extra: string): string {
  return `
                  <${tag} id="${id}">${extra}
                    <correctfeedback>${esc(q.correctFeedback)}</correctfeedback>
                    <correctfeedbackformat>1</correctfeedbackformat>
                    <partiallycorrectfeedback>${esc(q.partialFeedback)}</partiallycorrectfeedback>
                    <partiallycorrectfeedbackformat>1</partiallycorrectfeedbackformat>
                    <incorrectfeedback>${esc(q.incorrectFeedback)}</incorrectfeedback>
                    <incorrectfeedbackformat>1</incorrectfeedbackformat>`;
}

/** One <answer> row as Moodle's question_answers table backs it up. */
const answerRow = (aid: number, text: string, format: 0 | 1 | 2, fraction: number, feedback: string) => `
                    <answer id="${aid}">
                      <answertext>${esc(text)}</answertext>
                      <answerformat>${format}</answerformat>
                      <fraction>${dec7(fraction)}</fraction>
                      <feedback>${esc(feedback)}</feedback>
                      <feedbackformat>1</feedbackformat>
                    </answer>`;

/** Moodle's numerical unit settings for Quizby's three unit modes (qtype_numerical constants). */
export function numericalUnitOptions(c: Pick<Extract<QuestionContent, { qtype: 'numerical' }>, 'unitMode' | 'units' | 'unitDisplay' | 'unitPenalty' | 'unitsLeft'>) {
  const display = { input: 0, radio: 1, select: 2 }[c.unitDisplay];
  if (c.unitMode === 'none' || !c.units.length) return { showunits: 3, unitgradingtype: 0, unitpenalty: 0.1, unitsleft: 0 };
  if (c.unitMode === 'optional') return { showunits: 0, unitgradingtype: 0, unitpenalty: 0.1, unitsleft: c.unitsLeft ? 1 : 0 };
  return { showunits: display, unitgradingtype: 1, unitpenalty: c.unitPenalty, unitsleft: c.unitsLeft ? 1 : 0 };
}

/** Moodle's ordering grading types (qtype_ordering_question::GRADING_*). */
export const ORDERING_GRADING_NUMBER: Record<string, number> = {
  ALL_OR_NOTHING: -1, ABSOLUTE_POSITION: 0, RELATIVE_NEXT_EXCLUDE_LAST: 1, RELATIVE_NEXT_INCLUDE_LAST: 2,
  RELATIVE_ONE_PREVIOUS_AND_NEXT: 3, RELATIVE_ALL_PREVIOUS_AND_NEXT: 4, LONGEST_ORDERED_SUBSET: 5, LONGEST_CONTIGUOUS_SUBSET: 6, RELATIVE_TO_CORRECT: 7,
};

/** Moodle's tolerance types and answer formats for the calculated types (question_calculated). */
export const TOLERANCE_TYPE = { relative: 1, nominal: 2, geometric: 3 } as const;
export const ANSWER_FORMAT = { decimals: 1, significant: 2 } as const;
/** A wildcard's generator settings as Moodle keeps them: "uniform:1:10:1". */
export const datasetOptions = (w: Wildcard) => `${w.distribution}:${w.min}:${w.max}:${w.decimals}`;

/** Ids for dataset definitions, their items and calculated records, unique in one backup. */
let calcRowId = 0;

/**
 * The calculated types' plugin data, as Moodle 4.5 and 5.x back them up: answers (formulas), units (not for multiple
 * choice), the wildcards as private dataset definitions (category 0) with their values, one calculated record per
 * answer, and the options (simple calculated has none).
 */
function calculatedXml(c: Extract<QuestionContent, { qtype: 'calculated' | 'calculatedsimple' | 'calculatedmulti' }>, id: number, nextAnswer: () => number): { xml: string; penalty: number } {
  const multi = c.qtype === 'calculatedmulti';
  const rows = multi
    ? c.choices.map((ch) => ({ text: ch.text, fraction: ch.fraction, feedback: ch.feedback, tolerance: 0.01, toleranceType: 'relative' as const, format: ch.format, length: ch.length }))
    : c.answers.map((a) => ({ text: a.formula.trim(), fraction: a.fraction, feedback: a.feedback, tolerance: a.tolerance, toleranceType: a.toleranceType, format: a.format, length: a.length }));
  const ids = rows.map(() => nextAnswer());
  const answers = rows.map((r, i) => answerRow(ids[i], r.text, multi ? 2 : 0, r.fraction, r.feedback)).join('');
  let units = '';
  let options = '';
  if (!multi) {
    const o = numericalUnitOptions(c);
    units = (o.showunits === 3 ? [] : c.units).map((u, i) => `
                    <numerical_unit id="${id * 100 + i + 1}">
                      <multiplier>${u.multiplier}</multiplier>
                      <unit>${esc(u.name.trim())}</unit>
                    </numerical_unit>`).join('');
    options = `
                    <numerical_option id="${id}">
                      <showunits>${o.showunits}</showunits>
                      <unitsleft>${o.unitsleft}</unitsleft>
                      <unitgradingtype>${o.unitgradingtype}</unitgradingtype>
                      <unitpenalty>${dec7(o.unitpenalty)}</unitpenalty>
                    </numerical_option>`;
  }
  const datasets = c.wildcards.map((w) => `
                    <dataset_definition id="${++calcRowId}">
                      <category>0</category>
                      <name>${esc(w.name)}</name>
                      <type>1</type>
                      <options>${esc(datasetOptions(w))}</options>
                      <itemcount>${w.values.length}</itemcount>
                      <dataset_items>${w.values.map((v, i) => `
                        <dataset_item id="${++calcRowId}">
                          <number>${i + 1}</number>
                          <value>${esc(v.trim())}</value>
                        </dataset_item>`).join('')}
                      </dataset_items>
                    </dataset_definition>`).join('');
  const records = rows.map((r, i) => `
                    <calculated_record id="${++calcRowId}">
                      <answer>${ids[i]}</answer>
                      <tolerance>${r.tolerance}</tolerance>
                      <tolerancetype>${TOLERANCE_TYPE[r.toleranceType]}</tolerancetype>
                      <correctanswerlength>${r.length}</correctanswerlength>
                      <correctanswerformat>${ANSWER_FORMAT[r.format]}</correctanswerformat>
                    </calculated_record>`).join('');
  const fb = multi ? c : { correctFeedback: '', partialFeedback: '', incorrectFeedback: '' };
  const calcOptions = c.qtype === 'calculatedsimple' ? '' : `
                    <calculated_option id="${id}">
                      <synchronize>0</synchronize>
                      <single>${multi && c.single ? 1 : 0}</single>
                      <shuffleanswers>${multi ? (c.shuffle ? 1 : 0) : 1}</shuffleanswers>
                      <correctfeedback>${esc(fb.correctFeedback)}</correctfeedback>
                      <correctfeedbackformat>1</correctfeedbackformat>
                      <partiallycorrectfeedback>${esc(fb.partialFeedback)}</partiallycorrectfeedback>
                      <partiallycorrectfeedbackformat>1</partiallycorrectfeedbackformat>
                      <incorrectfeedback>${esc(fb.incorrectFeedback)}</incorrectfeedback>
                      <incorrectfeedbackformat>1</incorrectfeedbackformat>
                      <answernumbering>${multi ? c.numbering : 'abc'}</answernumbering>
                      <shownumcorrect>0</shownumcorrect>
                    </calculated_option>`;
  return { penalty: c.penalty, xml: `
                <plugin_qtype_${c.qtype}_question>
                  <answers>${answers}
                  </answers>
                  <numerical_units>${units}
                  </numerical_units>
                  <numerical_options>${options}
                  </numerical_options>
                  <dataset_definitions>${datasets}
                  </dataset_definitions>
                  <calculated_records>${records}
                  </calculated_records>
                  <calculated_options>${calcOptions}
                  </calculated_options>
                </plugin_qtype_${c.qtype}_question>` };
}

/** Child question ids of each Cloze question in the backup being written, by the parent's id. */
const clozeChildIds = new Map<number, number[]>();

/** Moodle's "length": 0 for information-only types, which Moodle does not number. */
export const questionLength = (c: QuestionContent) => (c.qtype === 'description' ? 0 : 1);

function pluginXml(c: QuestionContent, id: number, nextAnswer: () => number): { xml: string; penalty: number } {
  if (c.qtype === 'multichoice') {
    const answers = c.choices.map((ch) => answerRow(nextAnswer(), ch.text, 1, ch.fraction, ch.feedback)).join('');
    return { penalty: c.penalty, xml: `
                <plugin_qtype_multichoice_question>
                  <answers>${answers}
                  </answers>${combined(id, 'multichoice', c, `
                    <layout>0</layout>
                    <single>${c.single ? 1 : 0}</single>
                    <shuffleanswers>${c.shuffle ? 1 : 0}</shuffleanswers>`)}
                    <answernumbering>${c.numbering}</answernumbering>
                    <shownumcorrect>0</shownumcorrect>
                    <showstandardinstruction>1</showstandardinstruction>
                  </multichoice>
                </plugin_qtype_multichoice_question>` };
  }
  if (c.qtype === 'truefalse') {
    const t = nextAnswer(), f = nextAnswer();
    return { penalty: 1, xml: `
                <plugin_qtype_truefalse_question>
                  <answers>${answerRow(t, 'True', 0, c.correct ? 1 : 0, c.feedbackTrue)}${answerRow(f, 'False', 0, c.correct ? 0 : 1, c.feedbackFalse)}
                  </answers>
                  <truefalse id="${id}">
                    <trueanswer>${t}</trueanswer>
                    <falseanswer>${f}</falseanswer>
                    <showstandardinstruction>0</showstandardinstruction>
                  </truefalse>
                </plugin_qtype_truefalse_question>` };
  }
  if (c.qtype === 'shortanswer') {
    const answers = c.answers.map((a) => answerRow(nextAnswer(), a.text, 0, a.fraction, a.feedback)).join('');
    return { penalty: c.penalty, xml: `
                <plugin_qtype_shortanswer_question>
                  <answers>${answers}
                  </answers>
                  <shortanswer id="${id}">
                    <usecase>${c.caseSensitive ? 1 : 0}</usecase>
                  </shortanswer>
                </plugin_qtype_shortanswer_question>` };
  }
  if (c.qtype === 'numerical') {
    const ids = c.answers.map(() => nextAnswer());
    const answers = c.answers.map((a, i) => answerRow(ids[i], a.value.trim().replace(',', '.'), 0, a.fraction, a.feedback)).join('');
    const records = c.answers.map((a, i) => `
                    <numerical_record id="${ids[i]}">
                      <answer>${ids[i]}</answer>
                      <tolerance>${a.tolerance}</tolerance>
                    </numerical_record>`).join('');
    const o = numericalUnitOptions(c);
    const units = o.showunits === 3 ? [] : c.units;
    const unitRows = units.map((u, i) => `
                    <numerical_unit id="${id * 100 + i + 1}">
                      <multiplier>${u.multiplier}</multiplier>
                      <unit>${esc(u.name.trim())}</unit>
                    </numerical_unit>`).join('');
    return { penalty: c.penalty, xml: `
                <plugin_qtype_numerical_question>
                  <answers>${answers}
                  </answers>
                  <numerical_units>${unitRows}
                  </numerical_units>
                  <numerical_options>
                    <numerical_option id="${id}">
                      <showunits>${o.showunits}</showunits>
                      <unitsleft>${o.unitsleft}</unitsleft>
                      <unitgradingtype>${o.unitgradingtype}</unitgradingtype>
                      <unitpenalty>${dec7(o.unitpenalty)}</unitpenalty>
                    </numerical_option>
                  </numerical_options>
                  <numerical_records>${records}
                  </numerical_records>
                </plugin_qtype_numerical_question>` };
  }
  if (c.qtype === 'match') {
    const matches = c.pairs.filter((p) => p.answer.trim() || (!p.extra && p.text.trim())).map((p) => `
                    <match id="${nextAnswer()}">
                      <questiontext>${p.extra ? '' : esc(p.text)}</questiontext>
                      <questiontextformat>1</questiontextformat>
                      <answertext>${esc(p.answer)}</answertext>
                    </match>`).join('');
    return { penalty: c.penalty, xml: `
                <plugin_qtype_match_question>
                  <matchoptions id="${id}">
                    <shuffleanswers>${c.shuffle ? 1 : 0}</shuffleanswers>
                    <correctfeedback>${esc(c.correctFeedback)}</correctfeedback>
                    <correctfeedbackformat>1</correctfeedbackformat>
                    <partiallycorrectfeedback>${esc(c.partialFeedback)}</partiallycorrectfeedback>
                    <partiallycorrectfeedbackformat>1</partiallycorrectfeedbackformat>
                    <incorrectfeedback>${esc(c.incorrectFeedback)}</incorrectfeedback>
                    <incorrectfeedbackformat>1</incorrectfeedbackformat>
                    <shownumcorrect>${c.showNumCorrect ? 1 : 0}</shownumcorrect>
                  </matchoptions>
                  <matches>${matches}
                  </matches>
                </plugin_qtype_match_question>` };
  }
  if (c.qtype === 'essay') {
    return { penalty: 0, xml: `
                <plugin_qtype_essay_question>
                  <essay id="${id}">
                    <responseformat>${c.responseFormat}</responseformat>
                    <responserequired>${c.responseRequired ? 1 : 0}</responserequired>
                    <responsefieldlines>${c.lines}</responsefieldlines>
                    <minwordlimit>${c.minWords ?? NULL}</minwordlimit>
                    <maxwordlimit>${c.maxWords ?? NULL}</maxwordlimit>
                    <attachments>${c.attachments}</attachments>
                    <attachmentsrequired>${c.attachmentsRequired}</attachmentsrequired>
                    <graderinfo>${esc(c.graderInfo)}</graderinfo>
                    <graderinfoformat>1</graderinfoformat>
                    <responsetemplate>${esc(c.template)}</responsetemplate>
                    <responsetemplateformat>1</responsetemplateformat>
                    <filetypeslist></filetypeslist>
                    <maxbytes>0</maxbytes>
                  </essay>
                </plugin_qtype_essay_question>` };
  }
  if (c.qtype === 'randomsamatch') {
    return { penalty: c.penalty, xml: `
                <plugin_qtype_randomsamatch_question>
                  <randomsamatch id="${id}">
                    <choose>${c.choose}</choose>
                    <subcats>${c.includeSubcategories ? 1 : 0}</subcats>
                    <correctfeedback>${esc(c.correctFeedback)}</correctfeedback>
                    <correctfeedbackformat>1</correctfeedbackformat>
                    <partiallycorrectfeedback>${esc(c.partialFeedback)}</partiallycorrectfeedback>
                    <partiallycorrectfeedbackformat>1</partiallycorrectfeedbackformat>
                    <incorrectfeedback>${esc(c.incorrectFeedback)}</incorrectfeedback>
                    <incorrectfeedbackformat>1</incorrectfeedbackformat>
                    <shownumcorrect>${c.showNumCorrect ? 1 : 0}</shownumcorrect>
                  </randomsamatch>
                </plugin_qtype_randomsamatch_question>` };
  }
  if (c.qtype === 'gapselect' || c.qtype === 'ddwtos') {
    // the group goes in the answer's feedback field: as text for gapselect, as a serialised PHP object for ddwtos
    const fb = (ch: (typeof c.choices)[number]) => {
      if (c.qtype === 'gapselect') return String(ch.group);
      const g = String(ch.group);
      const inf = 'infinite' in ch && ch.infinite ? 1 : 0;
      return `O:8:"stdClass":2:{s:9:"draggroup";s:${g.length}:"${g}";s:8:"infinite";b:${inf};}`;
    };
    const answers = c.choices.map((ch) => `
                    <answer id="${nextAnswer()}">
                      <answertext>${esc(ch.text)}</answertext>
                      <answerformat>1</answerformat>
                      <fraction>0.0000000</fraction>
                      <feedback>${esc(fb(ch))}</feedback>
                      <feedbackformat>0</feedbackformat>
                    </answer>`).join('');
    return { penalty: c.penalty, xml: `
                <plugin_qtype_${c.qtype}_question>
                  <answers>${answers}
                  </answers>
                  <${c.qtype} id="${id}">
                    <shuffleanswers>${c.shuffle ? 1 : 0}</shuffleanswers>
                    <correctfeedback>${esc(c.correctFeedback)}</correctfeedback>
                    <correctfeedbackformat>1</correctfeedbackformat>
                    <partiallycorrectfeedback>${esc(c.partialFeedback)}</partiallycorrectfeedback>
                    <partiallycorrectfeedbackformat>1</partiallycorrectfeedbackformat>
                    <incorrectfeedback>${esc(c.incorrectFeedback)}</incorrectfeedback>
                    <incorrectfeedbackformat>1</incorrectfeedbackformat>
                    <shownumcorrect>${c.showNumCorrect ? 1 : 0}</shownumcorrect>
                  </${c.qtype}>
                </plugin_qtype_${c.qtype}_question>` };
  }
  if (c.qtype === 'ordering') {
    // the right position of each item is its "fraction" (1, 2, 3 …)
    const answers = c.items.map((it, i) => `
                    <answer id="${nextAnswer()}">
                      <answertext>${esc(it.text)}</answertext>
                      <answerformat>1</answerformat>
                      <fraction>${dec7(i + 1)}</fraction>
                      <feedback></feedback>
                      <feedbackformat>0</feedbackformat>
                    </answer>`).join('');
    return { penalty: c.penalty, xml: `
                <plugin_qtype_ordering_question>
                  <answers>${answers}
                  </answers>
                  <ordering id="${id}">
                    <layouttype>${c.layout === 'horizontal' ? 1 : 0}</layouttype>
                    <selecttype>${{ all: 0, random: 1, contiguous: 2 }[c.select]}</selecttype>
                    <selectcount>${Math.max(2, Math.min(c.selectCount, c.items.length))}</selectcount>
                    <gradingtype>${ORDERING_GRADING_NUMBER[c.grading]}</gradingtype>
                    <showgrading>${c.showGrading ? 1 : 0}</showgrading>
                    <numberingstyle>${c.numbering}</numberingstyle>
                    <correctfeedback>${esc(c.correctFeedback)}</correctfeedback>
                    <correctfeedbackformat>1</correctfeedbackformat>
                    <incorrectfeedback>${esc(c.incorrectFeedback)}</incorrectfeedback>
                    <incorrectfeedbackformat>1</incorrectfeedbackformat>
                    <partiallycorrectfeedback>${esc(c.partialFeedback)}</partiallycorrectfeedback>
                    <partiallycorrectfeedbackformat>1</partiallycorrectfeedbackformat>
                    <shownumcorrect>${c.showNumCorrect ? 1 : 0}</shownumcorrect>
                  </ordering>
                </plugin_qtype_ordering_question>` };
  }
  if (c.qtype === 'multianswer') {
    // the parts are child questions; the parent lists them in order (their ids come from the question numbering)
    return { penalty: c.penalty, xml: `
                <plugin_qtype_multianswer_question>
                  <answers>
                  </answers>
                  <multianswer id="${id}">
                    <question>${id}</question>
                    <sequence>${(clozeChildIds.get(id) ?? []).join(',')}</sequence>
                  </multianswer>
                </plugin_qtype_multianswer_question>` };
  }
  if (c.qtype === 'description') return { penalty: 0, xml: '' };
  if (c.qtype === 'calculated' || c.qtype === 'calculatedsimple' || c.qtype === 'calculatedmulti') return calculatedXml(c, id, nextAnswer);
  if (c.qtype === 'ddmarker') {
    const markerNo = new Map(c.markers.map((m, i) => [m.id, i + 1]));
    const drags = c.markers.map((m, i) => `
                    <drag id="${i + 1}">
                      <no>${i + 1}</no>
                      <infinite>${m.infinite ? 1 : 0}</infinite>
                      <label>${esc(m.label)}</label>
                      <noofdrags>${m.infinite ? 1 : m.count}</noofdrags>
                    </drag>`).join('');
    const drops = c.zones.map((z, i) => {
      const choice = markerNo.get(z.markerId);
      if (!choice) throw new ExportError(`A drop zone in "${c.name}" points at a marker that does not exist.`);
      return `
                    <drop id="${i + 1}">
                      <no>${i + 1}</no>
                      <shape>${z.shape}</shape>
                      <coords>${zoneCoords(z)}</coords>
                      <choice>${choice}</choice>
                    </drop>`;
    }).join('');
    return { penalty: c.penalty, xml: `
                <plugin_qtype_ddmarker_question>${combined(id, 'ddmarker', c, `
                    <shuffleanswers>${c.shuffle ? 1 : 0}</shuffleanswers>`)}
                    <shownumcorrect>0</shownumcorrect>
                    <showmisplaced>${c.showMisplaced ? 1 : 0}</showmisplaced>
                  </ddmarker>
                  <drags>${drags}
                  </drags>
                  <drops>${drops}
                  </drops>
                </plugin_qtype_ddmarker_question>` };
  }

  const dragNo = new Map(c.drags.map((d, i) => [d.id, i + 1]));
  const drags = c.drags.map((d, i) => `
                    <drag id="${i + 1}">
                      <no>${i + 1}</no>
                      <draggroup>${d.group}</draggroup>
                      <infinite>${d.infinite ? 1 : 0}</infinite>
                      <label>${esc(d.label)}</label>
                    </drag>`).join('');
  const drops = c.drops.map((d, i) => {
    const choice = dragNo.get(d.dragId);
    if (!choice) throw new ExportError(`A drop zone in "${c.name}" points at a label that does not exist.`);
    return `
                    <drop id="${i + 1}">
                      <no>${i + 1}</no>
                      <xleft>${Math.round(d.x)}</xleft>
                      <ytop>${Math.round(d.y)}</ytop>
                      <choice>${choice}</choice>
                      <label>${esc(d.label)}</label>
                    </drop>`;
  }).join('');
  return { penalty: c.penalty, xml: `
                <plugin_qtype_ddimageortext_question>${combined(id, 'ddimageortext', c, `
                    <shuffleanswers>${c.shuffle ? 1 : 0}</shuffleanswers>`)}
                    <shownumcorrect>0</shownumcorrect>
                  </ddimageortext>
                  <drags>${drags}
                  </drags>
                  <drops>${drops}
                  </drops>
                </plugin_qtype_ddimageortext_question>` };
}

/**
 * A Cloze part as Moodle stores it: a child question of its own type, whose text is the part's code, whose mark is
 * the part's weight, with no penalty of its own. Multiple-choice parts keep how they're shown in `layout`.
 */
function clozeChild(part: ClozePart, parentName: string): { content: QuestionContent; layout: number } {
  const base = { name: parentName, text: clozeCode(part), textFiles: [], generalFeedback: '', defaultMark: part.weight, hints: [] as string[], penalty: 0 };
  if (part.kind === 'shortanswer') {
    return { layout: 0, content: { ...base, qtype: 'shortanswer', caseSensitive: part.caseSensitive, answers: part.answers.map((a) => ({ id: a.id, text: a.text, fraction: Math.max(0, a.fraction), feedback: a.feedback })) } };
  }
  if (part.kind === 'numerical') {
    return { layout: 0, content: { ...base, qtype: 'numerical', unitMode: 'none', units: [], unitPenalty: 1, unitDisplay: 'input', unitsLeft: false,
      answers: part.answers.map((a) => ({ id: a.id, value: a.text, tolerance: a.tolerance, fraction: Math.max(0, a.fraction), feedback: a.feedback })) } };
  }
  return { layout: { dropdown: 0, vertical: 1, horizontal: 2 }[part.display], content: {
    ...base, qtype: 'multichoice', single: part.kind === 'multichoice', shuffle: part.shuffle, numbering: 'none',
    correctFeedback: '', partialFeedback: '', incorrectFeedback: '',
    choices: part.answers.map((a) => ({ id: a.id, text: a.text, fraction: a.fraction, feedback: a.feedback })),
  } };
}

function questionsXml(b: ExportBundle, catNum: (id: string) => number, qNum: (id: string) => number, tagNum: (name: string) => number, now: number): string {
  let answerId = 0;
  calcRowId = 0;
  const nextAnswer = () => ++answerId;
  const stamp = () => `quizby+${now}+${randomHex(3)}`;
  const entry = (q: ExportQuestion): string => {
    const id = qNum(q.entryId);
    const c = q.content;
    // Cloze: number the parts first, so the parent can list them
    const children = c.qtype === 'multianswer' ? c.parts.map((part, i) => ({ id: qNum(`${q.entryId}#part${i + 1}`), ...clozeChild(part, c.name) })) : [];
    if (children.length) clozeChildIds.set(id, children.map((ch) => ch.id));
    const childXml = children.map((ch) => {
      let plugin = pluginXml(ch.content, ch.id, nextAnswer).xml;
      if (ch.content.qtype === 'multichoice') {
        plugin = plugin.replace('<layout>0</layout>', `<layout>${ch.layout}</layout>`)
          .replace('<answernumbering>none</answernumbering>', '<answernumbering>0</answernumbering>')
          .replace('<showstandardinstruction>1</showstandardinstruction>', '<showstandardinstruction>0</showstandardinstruction>');
      }
      return entryXml(ch.id, id, ch.content, 0, plugin, '', '', q.categoryId, null, q.version);
    }).join('');
    const plugin = pluginXml(c, id, nextAnswer);
    const hints = c.hints.map((h, i) => `
                  <question_hint id="${id * 100 + i + 1}">
                    <hint>${esc(h)}</hint>
                    <hintformat>1</hintformat>
                    <shownumcorrect>${NULL}</shownumcorrect>
                    <clearwrong>${NULL}</clearwrong>
                    <options>${NULL}</options>
                  </question_hint>`).join('');
    const tags = q.tags.map((t) => `
                  <tag id="${tagNum(t)}">
                    <name>${esc(t.toLowerCase())}</name>
                    <rawname>${esc(t)}</rawname>
                  </tag>`).join('');
    // a Cloze question's mark is the sum of its parts' weights, as Moodle keeps it
    const mark = c.qtype === 'multianswer' ? c.parts.reduce((sum, part) => sum + part.weight, 0) : c.defaultMark;
    return entryXml(id, 0, { ...c, defaultMark: mark }, plugin.penalty, plugin.xml, hints, tags, q.categoryId, q.idnumber, q.version) + childXml;
  };
  /** One question bank entry with its one version: the question, its plugin data, hints and tags. */
  const entryXml = (id: number, parent: number, c: QuestionContent, penalty: number, pluginXmlText: string, hints: string, tags: string,
    categoryId: string, idnumber: string | null, version: number) => `
      <question_bank_entry id="${id}">
        <questioncategoryid>${catNum(categoryId)}</questioncategoryid>
        <idnumber>${idnumber ? esc(idnumber) : NULL}</idnumber>
        <ownerid>${NULL}</ownerid>
        <question_version>
          <question_versions id="${id}">
            <version>${version}</version>
            <status>ready</status>
            <questions>
              <question id="${id}">
                <parent>${parent}</parent>
                <name>${esc(c.name)}</name>
                <questiontext>${esc(c.text)}</questiontext>
                <questiontextformat>1</questiontextformat>
                <generalfeedback>${esc(c.generalFeedback)}</generalfeedback>
                <generalfeedbackformat>1</generalfeedbackformat>
                <defaultmark>${dec7(c.defaultMark)}</defaultmark>
                <penalty>${dec7(penalty)}</penalty>
                <qtype>${c.qtype}</qtype>
                <length>${questionLength(c)}</length>
                <stamp>${stamp()}</stamp>
                <timecreated>${now}</timecreated>
                <timemodified>${now}</timemodified>
                <createdby>${NULL}</createdby>
                <modifiedby>${NULL}</modifiedby>${pluginXmlText}
                <question_hints>${hints}
                </question_hints>
                <tags>${tags}
                </tags>
              </question>
            </questions>
          </question_versions>
        </question_version>
      </question_bank_entry>`;
  const cat = (id: number, name: string, parent: number, sortorder: number, body: string) => `
  <question_category id="${id}">
    <name>${esc(name)}</name>
    <contextid>${ID.context}</contextid>
    <contextlevel>70</contextlevel>
    <contextinstanceid>${ID.module}</contextinstanceid>
    <info></info>
    <infoformat>0</infoformat>
    <stamp>${stamp()}</stamp>
    <parent>${parent}</parent>
    <sortorder>${sortorder}</sortorder>
    <idnumber>${NULL}</idnumber>
    <question_bank_entries>${body}
    </question_bank_entries>
  </question_category>`;
  const cats = b.categories.map((c, i) => cat(catNum(c.id), c.name, c.parentId ? catNum(c.parentId) : ID.topCat, i + 1,
    b.questions.filter((q) => q.categoryId === c.id).map(entry).join(''))).join('');
  return `${head}<question_categories>${cat(ID.topCat, 'top', 0, 0, '')}${cats}\n</question_categories>`;
}

// ---------- quiz.xml ----------

function quizXml(b: ExportBundle, catNum: (id: string) => number, qNum: (id: string) => number, tagNum: (name: string) => number, now: number): string {
  /**
   * A random slot's filter. Without tags: the 4.3+ format. With tags: the pre-4.3 format, which both versions
   * convert on restore so the tags survive. 4.5 finds each tag by name (it keeps the new format's tag ids as they
   * are, which only works on the site that wrote them); 5.x maps the old id through the backup's own tags, which
   * is why tag ids are one per name.
   */
  const randomFilter = (slot: Extract<Slot, { kind: 'random' }>) => {
    if (!slot.tags.length) {
      return { filter: { category: { jointype: 1, values: [catNum(slot.categoryId)], filteroptions: { includesubcategories: slot.includeSubcategories } } } };
    }
    const names = [...new Map(slot.tags.map((t) => [t.trim().toLowerCase(), t.trim()])).values()];
    return {
      questioncategoryid: catNum(slot.categoryId),
      includingsubcategories: slot.includeSubcategories ? 1 : 0,
      tags: names.map((t) => `${tagNum(t)},${t.toLowerCase()}`),
    };
  };
  const q = b.quiz;
  const s = q.settings;
  const byEntry = new Map(b.questions.map((x) => [x.entryId, x]));
  const flat = flattenSlots(q);
  const markOf = (slot: (typeof flat)[number]['slot']) =>
    slot.kind === 'question' ? slot.maxMark ?? byEntry.get(slot.entryId)!.content.defaultMark : slot.maxMark;
  const sumgrades = flat.reduce((sum, f) => sum + markOf(f.slot), 0);
  /**
   * Completion as Moodle checks it: the rules only count in automatic mode, passing needs a grade, and
   * "or all attempts used" needs passing (the quiz form enforces the same).
   */
  const c = s.completion;
  const auto = c.mode === 'auto';
  const completion = { attemptsExhausted: auto && c.receiveGrade && c.passGrade && c.attemptsExhausted, minAttempts: auto ? c.minAttempts : 0 };
  // Grade items (Moodle 4.4+): one per section, named by its heading, when asked for.
  const gradeItems = s.gradeItemPerSection ? q.sections.map((sec, i) => ({ id: i + 1, sectionId: sec.id, name: sec.heading.trim() || `Part ${i + 1}` })) : [];
  const gradeItemOf = new Map<string, number>();
  for (const f of flat) {
    const gi = gradeItems.find((g) => g.sectionId === f.section.id);
    if (gi) gradeItemOf.set(f.slot.id, gi.id);
  }
  let setRef = 0;
  const instances = flat.map(({ slot, number, page }) => {
    const ref = slot.kind === 'question'
      ? `
        <question_reference id="${number}">
          <usingcontextid>${ID.context}</usingcontextid>
          <component>mod_quiz</component>
          <questionarea>slot</questionarea>
          <questionbankentryid>${qNum(slot.entryId)}</questionbankentryid>
          <version>${NULL}</version>
        </question_reference>`
      : `
        <question_set_reference id="${++setRef}">
          <usingcontextid>${ID.context}</usingcontextid>
          <component>mod_quiz</component>
          <questionarea>slot</questionarea>
          <questionscontextid>${ID.context}</questionscontextid>
          <filtercondition>${esc(JSON.stringify(randomFilter(slot)))}</filtercondition>
        </question_set_reference>`;
    return `
      <question_instance id="${number}">
        <quizid>${ID.quiz}</quizid>
        <slot>${number}</slot>
        <page>${page}</page>
        <displaynumber>${NULL}</displaynumber>
        <requireprevious>${slot.kind === 'question' && slot.requirePrevious ? 1 : 0}</requireprevious>
        <maxmark>${dec7(markOf(slot))}</maxmark>
        <quizgradeitemid>${gradeItemOf.get(slot.id) ?? NULL}</quizgradeitemid>${ref}
      </question_instance>`;
  }).join('');
  const sections = flat.filter((f) => f.firstInSection).map((f, i) => `
      <section id="${i + 1}">
        <firstslot>${f.number}</firstslot>
        <heading>${esc(f.section.heading)}</heading>
        <shufflequestions>${f.section.shuffle ? 1 : 0}</shufflequestions>
      </section>`).join('');
  const bands = [...s.overallFeedback].sort((a, z) => z.fromPercent - a.fromPercent);
  const feedbacks = bands.map((f, i) => `
      <feedback id="${i + 1}">
        <feedbacktext>${esc(f.text)}</feedbacktext>
        <feedbacktextformat>1</feedbacktextformat>
        <mingrade>${dec5((f.fromPercent / 100) * s.maxGrade)}</mingrade>
        <maxgrade>${dec5(i === 0 ? s.maxGrade + 1 : (bands[i - 1].fromPercent / 100) * s.maxGrade)}</maxgrade>
      </feedback>`).join('');
  const r = s.review;
  const grademethod = { highest: 1, average: 2, first: 3, last: 4 }[s.gradeMethod];
  return `${head}<activity id="${ID.quiz}" moduleid="${ID.module}" modulename="quiz" contextid="${ID.context}">
  <quiz id="${ID.quiz}">
    <name>${esc(b.title)}</name>
    <intro>${esc(s.intro)}</intro>
    <introformat>1</introformat>
    <timeopen>${s.openAt ?? 0}</timeopen>
    <timeclose>${s.closeAt ?? 0}</timeclose>
    <timelimit>${s.timeLimitSeconds}</timelimit>
    <overduehandling>${s.whenTimeExpires}</overduehandling>
    <graceperiod>${s.whenTimeExpires === 'graceperiod' ? s.gracePeriodSeconds : 0}</graceperiod>
    <preferredbehaviour>${s.behaviour}</preferredbehaviour>
    <canredoquestions>${s.canRedoQuestions ? 1 : 0}</canredoquestions>
    <attempts_number>${s.attempts}</attempts_number>
    <attemptonlast>${s.eachAttemptBuildsOnLast ? 1 : 0}</attemptonlast>
    <grademethod>${grademethod}</grademethod>
    <decimalpoints>2</decimalpoints>
    <questiondecimalpoints>-1</questiondecimalpoints>
    <reviewattempt>${reviewBits(r.attempt)}</reviewattempt>
    <reviewcorrectness>${reviewBits(r.correctness)}</reviewcorrectness>
    <reviewmaxmarks>${reviewBits(r.maxMarks)}</reviewmaxmarks>
    <reviewmarks>${reviewBits(r.marks)}</reviewmarks>
    <reviewspecificfeedback>${reviewBits(r.specificFeedback)}</reviewspecificfeedback>
    <reviewgeneralfeedback>${reviewBits(r.generalFeedback)}</reviewgeneralfeedback>
    <reviewrightanswer>${reviewBits(r.rightAnswer)}</reviewrightanswer>
    <reviewoverallfeedback>${reviewBits(r.overallFeedback)}</reviewoverallfeedback>
    <questionsperpage>1</questionsperpage>
    <navmethod>${s.navigation}</navmethod>
    <shuffleanswers>${s.shuffleAnswers ? 1 : 0}</shuffleanswers>
    <sumgrades>${dec5(sumgrades)}</sumgrades>
    <grade>${dec5(s.maxGrade)}</grade>
    <timecreated>${now}</timecreated>
    <timemodified>${now}</timemodified>
    <password>${esc(s.password)}</password>
    <subnet></subnet>
    <browsersecurity>-</browsersecurity>
    <delay1>${s.delay1Seconds}</delay1>
    <delay2>${s.delay2Seconds}</delay2>
    <showuserpicture>0</showuserpicture>
    <showblocks>0</showblocks>
    <completionattemptsexhausted>${completion.attemptsExhausted ? 1 : 0}</completionattemptsexhausted>
    <completionminattempts>${completion.minAttempts}</completionminattempts>${s.dueAt ? `
    <duedate>${s.dueAt}</duedate>` : ''}
    <allowofflineattempts>0</allowofflineattempts>
    <subplugin_quizaccess_seb_quiz>
    </subplugin_quizaccess_seb_quiz>
    <quiz_grade_items>${gradeItems.map((g) => `
      <quiz_grade_item id="${g.id}">
        <sortorder>${g.id}</sortorder>
        <name>${esc(g.name)}</name>
      </quiz_grade_item>`).join('')}
    </quiz_grade_items>
    <question_instances>${instances}
    </question_instances>
    <sections>${sections}
    </sections>
    <feedbacks>${feedbacks}
    </feedbacks>
    <overrides>
    </overrides>
    <grades>
    </grades>
    <attempts>
    </attempts>
  </quiz>
</activity>`;
}

// ---------- the rest ----------

function moduleXml(now: number, quiz: QuizDoc): string {
  const c = quiz.settings.completion;
  const tracking = { none: 0, manual: 1, auto: 2 }[c.mode];
  const grade = c.mode === 'auto' && c.receiveGrade;
  return `${head}<module id="${ID.module}" version="2024100700">
  <modulename>quiz</modulename>
  <sectionid>${ID.section}</sectionid>
  <sectionnumber>0</sectionnumber>
  <idnumber></idnumber>
  <added>${now}</added>
  <score>0</score>
  <indent>0</indent>
  <visible>1</visible>
  <visibleoncoursepage>1</visibleoncoursepage>
  <visibleold>1</visibleold>
  <groupmode>0</groupmode>
  <groupingid>0</groupingid>
  <completion>${tracking}</completion>
  <completiongradeitemnumber>${grade ? 0 : NULL}</completiongradeitemnumber>
  <completionpassgrade>${grade && c.passGrade ? 1 : 0}</completionpassgrade>
  <completionview>0</completionview>
  <completionexpected>0</completionexpected>
  <availability>${NULL}</availability>
  <showdescription>0</showdescription>
  <downloadcontent>1</downloadcontent>
  <lang>${NULL}</lang>
  <tags>
  </tags>
</module>`;
}

function filesXml(rows: FileRow[], now: number): string {
  return `${head}<files>${rows.map((f) => `
  <file id="${f.id}">
    <contenthash>${f.hash}</contenthash>
    <contextid>${ID.context}</contextid>
    <component>${f.component}</component>
    <filearea>${f.area}</filearea>
    <itemid>${f.itemid}</itemid>
    <filepath>/</filepath>
    <filename>${f.filename === null ? '.' : esc(f.filename)}</filename>
    <userid>${NULL}</userid>
    <filesize>${f.data ? f.data.length : 0}</filesize>
    <mimetype>${f.mimetype ?? NULL}</mimetype>
    <status>0</status>
    <timecreated>${now}</timecreated>
    <timemodified>${now}</timemodified>
    <source>${NULL}</source>
    <author>${NULL}</author>
    <license>${NULL}</license>
    <sortorder>0</sortorder>
    <repositorytype>${NULL}</repositorytype>
    <repositoryid>${NULL}</repositoryid>
    <reference>${NULL}</reference>
  </file>`).join('')}\n</files>`;
}

function gradeItem(id: number, title: string, quiz: QuizDoc, course: boolean, now: number): string {
  const s = quiz.settings;
  return `
    <grade_item id="${id}">
      <categoryid>${course ? NULL : ID.gradeCategory}</categoryid>
      <itemname>${course ? NULL : esc(title)}</itemname>
      <itemtype>${course ? 'course' : 'mod'}</itemtype>
      <itemmodule>${course ? NULL : 'quiz'}</itemmodule>
      <iteminstance>${course ? ID.gradeCategory : ID.quiz}</iteminstance>
      <itemnumber>${course ? NULL : 0}</itemnumber>
      <iteminfo>${NULL}</iteminfo>
      <idnumber>${course ? NULL : ''}</idnumber>
      <calculation>${NULL}</calculation>
      <gradetype>1</gradetype>
      <grademax>${dec5(s.maxGrade)}</grademax>
      <grademin>0.00000</grademin>
      <scaleid>${NULL}</scaleid>
      <outcomeid>${NULL}</outcomeid>
      <gradepass>${dec5(course ? 0 : s.gradeToPass)}</gradepass>
      <multfactor>1.00000</multfactor>
      <plusfactor>0.00000</plusfactor>
      <aggregationcoef>0.00000</aggregationcoef>
      <aggregationcoef2>${course ? '0.00000' : '1.00000'}</aggregationcoef2>
      <weightoverride>0</weightoverride>
      <sortorder>${course ? 1 : 2}</sortorder>
      <display>0</display>
      <decimals>${NULL}</decimals>
      <hidden>0</hidden>
      <locked>0</locked>
      <locktime>0</locktime>
      <needsupdate>0</needsupdate>
      <timecreated>${now}</timecreated>
      <timemodified>${now}</timemodified>
      <grade_grades>
      </grade_grades>
    </grade_item>`;
}

function gradebookXml(title: string, quiz: QuizDoc, now: number): string {
  return `${head}<gradebook>
  <attributes>
  </attributes>
  <grade_categories>
    <grade_category id="${ID.gradeCategory}">
      <parent>${NULL}</parent>
      <depth>1</depth>
      <path>/${ID.gradeCategory}/</path>
      <fullname>?</fullname>
      <aggregation>13</aggregation>
      <keephigh>0</keephigh>
      <droplow>0</droplow>
      <aggregateonlygraded>1</aggregateonlygraded>
      <aggregateoutcomes>0</aggregateoutcomes>
      <timecreated>${now}</timecreated>
      <timemodified>${now}</timemodified>
      <hidden>0</hidden>
    </grade_category>
  </grade_categories>
  <grade_items>${gradeItem(ID.courseGradeItem, title, quiz, true, now)}
  </grade_items>
  <grade_letters>
  </grade_letters>
  <grade_settings>
  </grade_settings>
</gradebook>`;
}

function moodleBackupXml(title: string, filename: string, now: number): string {
  const dir = `quiz_${ID.module}`;
  const setting = (name: string, value: string | number) => `
      <setting>
        <level>root</level>
        <name>${name}</name>
        <value>${value}</value>
      </setting>`;
  const roots: [string, string | number][] = [
    ['filename', filename], ['users', 0], ['anonymize', 0], ['role_assignments', 0], ['activities', 1], ['blocks', 1],
    ['files', 1], ['filters', 1], ['comments', 0], ['badges', 0], ['calendarevents', 1], ['userscompletion', 0], ['logs', 0],
    ['grade_histories', 0], ['questionbank', 1], ['groups', 1], ['competencies', 1], ['customfield', 1],
    ['contentbankcontent', 1], ['xapistate', 0], ['legacyfiles', 1],
  ];
  return `${head}<moodle_backup>
  <information>
    <name>${esc(filename)}</name>
    <moodle_version>2024100700</moodle_version>
    <moodle_release>4.5</moodle_release>
    <backup_version>2024100700</backup_version>
    <backup_release>4.5</backup_release>
    <backup_date>${now}</backup_date>
    <mnet_remoteusers>0</mnet_remoteusers>
    <include_files>1</include_files>
    <include_file_references_to_external_content>0</include_file_references_to_external_content>
    <original_wwwroot>https://quizby.invalid</original_wwwroot>
    <original_site_identifier_hash>62656e627572000000000000000000ff</original_site_identifier_hash>
    <original_course_id>1</original_course_id>
    <original_course_format>topics</original_course_format>
    <original_course_fullname>Quizby</original_course_fullname>
    <original_course_shortname>Quizby</original_course_shortname>
    <original_course_startdate>0</original_course_startdate>
    <original_course_enddate>0</original_course_enddate>
    <original_course_contextid>2</original_course_contextid>
    <original_system_contextid>1</original_system_contextid>
    <details>
      <detail backup_id="${randomHex(16)}">
        <type>activity</type>
        <format>moodle2</format>
        <interactive>1</interactive>
        <mode>10</mode>
        <execution>1</execution>
        <executiontime>0</executiontime>
      </detail>
    </details>
    <contents>
      <activities>
        <activity>
          <moduleid>${ID.module}</moduleid>
          <sectionid>${ID.section}</sectionid>
          <modulename>quiz</modulename>
          <title>${esc(title)}</title>
          <directory>activities/${dir}</directory>
          <insubsection></insubsection>
        </activity>
      </activities>
    </contents>
    <settings>${roots.map(([n, v]) => setting(n, v)).join('')}
      <setting>
        <level>activity</level>
        <activity>${dir}</activity>
        <name>${dir}_included</name>
        <value>1</value>
      </setting>
      <setting>
        <level>activity</level>
        <activity>${dir}</activity>
        <name>${dir}_userinfo</name>
        <value>0</value>
      </setting>
    </settings>
  </information>
</moodle_backup>`;
}
