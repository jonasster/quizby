// Writes the questions of an export as Moodle XML, for a question bank. Random slots can't travel this way.

import { clozeText, zoneCoords, type QuestionContent } from '@quizby/schema';
import { ExportError, type ExportBundle, type ExportQuestion } from './bundle';
import { ANSWER_FORMAT, numericalUnitOptions, TOLERANCE_TYPE } from './mbz';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// CDATA can't contain "]]>", so split it where it appears.
const t = (s: string) => `<text><![CDATA[${s.replace(/]]>/g, ']]]]><![CDATA[>')}]]></text>`;
const pct = (f: number) => String(Math.round(f * 100000) / 1000);

function base64(data: Uint8Array): string {
  let s = '';
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}

export function buildMoodleXml(bundle: ExportBundle): string {
  const file = (mediaId: string, name: string) => {
    const f = bundle.files.get(mediaId);
    if (!f) throw new ExportError(`The file "${name}" is missing.`);
    return `<file name="${esc(name)}" path="/" encoding="base64">${base64(f.data)}</file>`;
  };
  const fb = (c: { correctFeedback: string; partialFeedback: string; incorrectFeedback: string }) => `
    <correctfeedback format="html">${t(c.correctFeedback)}</correctfeedback>
    <partiallycorrectfeedback format="html">${t(c.partialFeedback)}</partiallycorrectfeedback>
    <incorrectfeedback format="html">${t(c.incorrectFeedback)}</incorrectfeedback>`;
  const one = (q: ExportQuestion) => {
    const c: QuestionContent = q.content;
    const common = `
    <name>${t(c.name)}</name>
    <questiontext format="html">${t(c.text)}${c.textFiles.map((f) => file(f.mediaId, f.filename)).join('')}</questiontext>
    <generalfeedback format="html">${t(c.generalFeedback)}</generalfeedback>
    <defaultgrade>${c.defaultMark}</defaultgrade>
    <hidden>0</hidden>${q.idnumber ? `\n    <idnumber>${esc(q.idnumber)}</idnumber>` : ''}${c.hints.map((h) => `
    <hint format="html">${t(h)}</hint>`).join('')}${q.tags.length ? `
    <tags>${q.tags.map((tag) => `<tag>${t(tag)}</tag>`).join('')}</tags>` : ''}`;
    if (c.qtype === 'multichoice') {
      return `
  <question type="multichoice">${common}
    <penalty>${c.penalty}</penalty>
    <single>${c.single}</single>
    <shuffleanswers>${c.shuffle ? 1 : 0}</shuffleanswers>
    <answernumbering>${c.numbering}</answernumbering>${fb(c)}${c.choices.map((ch) => `
    <answer fraction="${pct(ch.fraction)}" format="html">${t(ch.text)}<feedback format="html">${t(ch.feedback)}</feedback></answer>`).join('')}
  </question>`;
    }
    if (c.qtype === 'truefalse') {
      return `
  <question type="truefalse">${common}
    <penalty>1</penalty>
    <answer fraction="${c.correct ? 100 : 0}" format="moodle_auto_format"><text>true</text><feedback format="html">${t(c.feedbackTrue)}</feedback></answer>
    <answer fraction="${c.correct ? 0 : 100}" format="moodle_auto_format"><text>false</text><feedback format="html">${t(c.feedbackFalse)}</feedback></answer>
  </question>`;
    }
    if (c.qtype === 'shortanswer') {
      return `
  <question type="shortanswer">${common}
    <penalty>${c.penalty}</penalty>
    <usecase>${c.caseSensitive ? 1 : 0}</usecase>${c.answers.map((a) => `
    <answer fraction="${pct(a.fraction)}" format="moodle_auto_format">${t(a.text)}<feedback format="html">${t(a.feedback)}</feedback></answer>`).join('')}
  </question>`;
    }
    if (c.qtype === 'numerical') {
      const o = numericalUnitOptions(c);
      const units = o.showunits === 3 ? [] : c.units;
      return `
  <question type="numerical">${common}
    <penalty>${c.penalty}</penalty>${c.answers.map((a) => `
    <answer fraction="${pct(a.fraction)}" format="moodle_auto_format">${t(a.value.trim().replace(',', '.'))}<feedback format="html">${t(a.feedback)}</feedback><tolerance>${a.tolerance}</tolerance></answer>`).join('')}${units.length ? `
    <units>${units.map((u) => `<unit><multiplier>${u.multiplier}</multiplier><unit_name>${esc(u.name.trim())}</unit_name></unit>`).join('')}</units>` : ''}
    <unitgradingtype>${o.unitgradingtype}</unitgradingtype>
    <unitpenalty>${o.unitpenalty}</unitpenalty>
    <showunits>${o.showunits}</showunits>
    <unitsleft>${o.unitsleft}</unitsleft>
  </question>`;
    }
    if (c.qtype === 'calculated' || c.qtype === 'calculatedsimple' || c.qtype === 'calculatedmulti') {
      // as Moodle's own export: the formulas, units (not for multiple choice), and each wildcard as a private dataset
      const multi = c.qtype === 'calculatedmulti';
      const rows = multi
        ? c.choices.map((ch) => ({ text: ch.text, fraction: ch.fraction, feedback: ch.feedback, tolerance: 0.01, toleranceType: 'relative' as const, format: ch.format, length: ch.length }))
        : c.answers.map((a) => ({ text: a.formula.trim(), fraction: a.fraction, feedback: a.feedback, tolerance: a.tolerance, toleranceType: a.toleranceType, format: a.format, length: a.length }));
      let units = '';
      if (!multi) {
        const o = numericalUnitOptions(c);
        const list = o.showunits === 3 ? [] : c.units;
        units = `
    <unitgradingtype>${o.unitgradingtype}</unitgradingtype>
    <unitpenalty>${o.unitpenalty}</unitpenalty>
    <showunits>${o.showunits}</showunits>
    <unitsleft>${o.unitsleft}</unitsleft>${list.length ? `
    <units>${list.map((u) => `<unit><multiplier>${u.multiplier}</multiplier><unit_name>${esc(u.name.trim())}</unit_name></unit>`).join('')}</units>` : ''}`;
      }
      return `
  <question type="${c.qtype}">${common}
    <penalty>${c.penalty}</penalty>
    <synchronize>0</synchronize>
    <single>${multi && c.single ? 1 : 0}</single>
    <answernumbering>${multi ? c.numbering : 'abc'}</answernumbering>
    <shuffleanswers>${multi && !c.shuffle ? 0 : 1}</shuffleanswers>${multi ? fb(c) : ''}${rows.map((r) => `
    <answer fraction="${pct(r.fraction)}"${multi ? ' format="plain_text"' : ''}>${t(r.text)}
      <tolerance>${r.tolerance}</tolerance>
      <tolerancetype>${TOLERANCE_TYPE[r.toleranceType]}</tolerancetype>
      <correctanswerformat>${ANSWER_FORMAT[r.format]}</correctanswerformat>
      <correctanswerlength>${r.length}</correctanswerlength>
      <feedback format="html">${t(r.feedback)}</feedback>
    </answer>`).join('')}${units}
    <dataset_definitions>${c.wildcards.map((w) => `
      <dataset_definition>
        <status><text>private</text></status>
        <name>${t(w.name)}</name>
        <type>calculated</type>
        <distribution><text>${w.distribution}</text></distribution>
        <minimum><text>${w.min}</text></minimum>
        <maximum><text>${w.max}</text></maximum>
        <decimals><text>${w.decimals}</text></decimals>
        <itemcount>${w.values.length}</itemcount>
        <dataset_items>${w.values.map((v, i) => `
          <dataset_item><number>${i + 1}</number><value>${esc(v.trim())}</value></dataset_item>`).join('')}
        </dataset_items>
        <number_of_items>${w.values.length}</number_of_items>
      </dataset_definition>`).join('')}
    </dataset_definitions>
  </question>`;
    }
    if (c.qtype === 'match') {
      return `
  <question type="matching">${common}
    <penalty>${c.penalty}</penalty>
    <shuffleanswers>${c.shuffle ? 'true' : 'false'}</shuffleanswers>${fb(c)}${c.showNumCorrect ? '\n    <shownumcorrect/>' : ''}${c.pairs.filter((p) => p.answer.trim() || (!p.extra && p.text.trim())).map((p) => `
    <subquestion format="html">${t(p.extra ? '' : p.text)}<answer>${t(p.answer)}</answer></subquestion>`).join('')}
  </question>`;
    }
    if (c.qtype === 'essay') {
      return `
  <question type="essay">${common}
    <penalty>0</penalty>
    <responseformat>${c.responseFormat}</responseformat>
    <responserequired>${c.responseRequired ? 1 : 0}</responserequired>
    <responsefieldlines>${c.lines}</responsefieldlines>${c.minWords ? `
    <minwordlimit>${c.minWords}</minwordlimit>` : ''}${c.maxWords ? `
    <maxwordlimit>${c.maxWords}</maxwordlimit>` : ''}
    <attachments>${c.attachments}</attachments>
    <attachmentsrequired>${c.attachmentsRequired}</attachmentsrequired>
    <maxbytes>0</maxbytes>
    <filetypeslist></filetypeslist>
    <graderinfo format="html">${t(c.graderInfo)}</graderinfo>
    <responsetemplate format="html">${t(c.template)}</responsetemplate>
  </question>`;
    }
    if (c.qtype === 'randomsamatch') {
      return `
  <question type="randomsamatch">${common}
    <penalty>${c.penalty}</penalty>${fb(c)}${c.showNumCorrect ? '\n    <shownumcorrect/>' : ''}
    <choose>${c.choose}</choose>
    <subcats>${c.includeSubcategories ? 1 : 0}</subcats>
  </question>`;
    }
    if (c.qtype === 'gapselect' || c.qtype === 'ddwtos') {
      const tag = c.qtype === 'gapselect' ? 'selectoption' : 'dragbox';
      return `
  <question type="${c.qtype}">${common}
    <penalty>${c.penalty}</penalty>
    <shuffleanswers>${c.shuffle ? 1 : 0}</shuffleanswers>${fb(c)}${c.showNumCorrect ? '\n    <shownumcorrect/>' : ''}${c.choices.map((ch) => `
    <${tag}>${t(ch.text)}<group>${ch.group}</group>${'infinite' in ch && ch.infinite ? '<infinite/>' : ''}</${tag}>`).join('')}
  </question>`;
    }
    if (c.qtype === 'ordering') {
      return `
  <question type="ordering">${common}
    <penalty>${c.penalty}</penalty>${fb(c)}
    <layouttype>${c.layout === 'horizontal' ? 'HORIZONTAL' : 'VERTICAL'}</layouttype>
    <selecttype>${c.select.toUpperCase()}</selecttype>
    <selectcount>${Math.max(2, Math.min(c.selectCount, c.items.length))}</selectcount>
    <gradingtype>${c.grading}</gradingtype>
    <showgrading>${c.showGrading ? 'SHOW' : 'HIDE'}</showgrading>
    <numberingstyle>${c.numbering}</numberingstyle>
    <shownumcorrect>${c.showNumCorrect ? 1 : 0}</shownumcorrect>${c.items.map((it, i) => `
    <answer fraction="${i + 1}" format="html">${t(it.text)}</answer>`).join('')}
  </question>`;
    }
    if (c.qtype === 'multianswer') {
      // Moodle XML carries a Cloze question as its text with the codes in it; Moodle makes the parts from them
      return `
  <question type="cloze">
    <name>${t(c.name)}</name>
    <questiontext format="html">${t(clozeText(c.text, c.parts))}${c.textFiles.map((f) => file(f.mediaId, f.filename)).join('')}</questiontext>
    <generalfeedback format="html">${t(c.generalFeedback)}</generalfeedback>
    <penalty>${c.penalty}</penalty>
    <hidden>0</hidden>${q.idnumber ? `\n    <idnumber>${esc(q.idnumber)}</idnumber>` : ''}${c.hints.map((h) => `
    <hint format="html">${t(h)}</hint>`).join('')}${q.tags.length ? `
    <tags>${q.tags.map((tag) => `<tag>${t(tag)}</tag>`).join('')}</tags>` : ''}
  </question>`;
    }
    if (c.qtype === 'description') {
      return `
  <question type="description">${common}
    <penalty>0</penalty>
  </question>`;
    }
    const bg = c.background;
    if (!bg) throw new ExportError(`"${c.name}" has no picture.`);
    if (c.qtype === 'ddmarker') {
      const markerNo = new Map(c.markers.map((m, i) => [m.id, i + 1]));
      return `
  <question type="ddmarker">${common}
    <penalty>${c.penalty}</penalty>${c.shuffle ? '\n    <shuffleanswers/>' : ''}${c.showMisplaced ? '\n    <showmisplaced/>' : ''}${fb(c)}
    ${file(bg.mediaId, bg.filename)}${c.markers.map((m, i) => `
    <drag><no>${i + 1}</no><text>${esc(m.label)}</text>${m.infinite ? '<infinite/>' : ''}<noofdrags>${m.infinite ? 1 : m.count}</noofdrags></drag>`).join('')}${c.zones.map((z, i) => `
    <drop><no>${i + 1}</no><shape>${z.shape}</shape><coords>${zoneCoords(z)}</coords><choice>${markerNo.get(z.markerId)}</choice></drop>`).join('')}
  </question>`;
    }
    const dragNo = new Map(c.drags.map((d, i) => [d.id, i + 1]));
    return `
  <question type="ddimageortext">${common}
    <penalty>${c.penalty}</penalty>${c.shuffle ? '\n    <shuffleanswers/>' : ''}${fb(c)}
    ${file(bg.mediaId, bg.filename)}${c.drags.map((d, i) => `
    <drag><no>${i + 1}</no><text>${esc(d.label)}</text><draggroup>${d.group}</draggroup>${d.infinite ? '<infinite/>' : ''}</drag>`).join('')}${c.drops.map((d, i) => `
    <drop><text>${esc(d.label)}</text><no>${i + 1}</no><choice>${dragNo.get(d.dragId)}</choice><xleft>${Math.round(d.x)}</xleft><ytop>${Math.round(d.y)}</ytop></drop>`).join('')}
  </question>`;
  };
  // Category paths: Moodle XML names a category by its path from the top of the course bank.
  const byId = new Map(bundle.categories.map((c) => [c.id, c]));
  const path = (id: string): string => {
    const c = byId.get(id)!;
    return c.parentId ? `${path(c.parentId)}/${c.name}` : c.name;
  };
  const body = bundle.categories.map((c) => {
    const qs = bundle.questions.filter((q) => q.categoryId === c.id);
    return `
  <question type="category">
    <category>${t(`$course$/top/${path(c.id)}`)}</category>
  </question>${qs.map(one).join('')}`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<quiz>${body}\n</quiz>\n`;
}
