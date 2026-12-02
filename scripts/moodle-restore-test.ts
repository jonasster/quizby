// End-to-end check against real Moodles. Two quizzes:
//   fixture         built directly with @quizby/moodle: every feature the backup writer has (random slots, images, sections …)
//   made in Quizby  made through Quizby's own API and editor helpers, the way a teacher makes one
// Each is restored on each test Moodle as admin and as an editing teacher, a student takes it, and the
// script checks what Moodle reports.
//   pnpm moodle:test            (both versions)
//   pnpm moodle:test 503        (one version)
// Needs the Docker test Moodles from tools/moodle (moodle.sh up 405|503). On Windows they run in WSL.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildMbz, sampleBundle } from '../packages/moodle/src/index.ts';
import { appQuizMbz, importedQuizMbz } from '../apps/server/src/fixture.ts';
import { gradeTries } from '../packages/schema/src/index.ts';
import { CASES, toResponse } from './grading-cases.ts';
import { readFileSync } from 'node:fs';

const root = resolve(import.meta.dirname, '..');
const versions = process.argv.slice(2).length ? process.argv.slice(2) : ['405', '503'];
const outDir = join(root, 'test-results');
mkdirSync(outDir, { recursive: true });

const win = process.platform === 'win32';
const linuxPath = (p: string) => (win ? p.replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`).replace(/\\/g, '/') : p);
const run = (script: string, ...args: string[]) => {
  const cmd = ['bash', linuxPath(join(root, 'tools/moodle', script)), ...args];
  const [bin, argv] = win ? ['wsl', ['-d', process.env.QUIZBY_WSL_DISTRO ?? 'Ubuntu-24.04', '--', ...cmd]] : [cmd[0], cmd.slice(1)];
  return execFileSync(bin, argv, { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
};

/** a check, optionally only on one Moodle version */
type Check = [string, RegExp, string?];

// Moodle's own Moodle XML export (tools/moodle/export_moodle_xml.sh), imported into Quizby and exported as a quiz.
const exportXml = join(outDir, 'moodle-export.xml');
run('export_moodle_xml.sh', linuxPath(exportXml), versions.includes('503') ? '503' : versions[0]);
const imported = await importedQuizMbz(readFileSync(exportXml, 'utf8'));
const importProblems = [
  ...imported.report.skipped.map((x) => `left out: ${x.question}`),
  ...imported.report.changed.map((x) => `changed: ${x.question}: ${x.message}`),
];
console.log(`Moodle's export into Quizby: ${imported.report.questions} questions, left out: ${imported.report.skipped.map((x) => x.question).join(', ') || 'none'}`);
if (importProblems.length || imported.report.questions !== 14) {
  console.error(`The import didn't take Moodle's export as it is:\n  ${importProblems.join('\n  ')}`);
  process.exit(1);
}
const app = await appQuizMbz();
const fixtures: { name: string; file: string; bytes: Uint8Array; checks: Check[]; gradeCases?: boolean }[] = [
  {
    name: 'fixture', file: 'fixture.mbz', bytes: await buildMbz(sampleBundle(), 'fixture.mbz'),
    checks: [
      ['restores', /restored as course \d+/],
      ['settings arrive', /attempts=3 grademethod=1 behaviour=deferredfeedback grade=20\.00000 sumgrades=7\.00000/],
      ['timing, navigation and pass grade', /timelimit=1800 navmethod=sequential gradepass=12\.00000/],
      ['section headings', /section from slot 4: 'Revision'/],
      ['overall feedback', /overall feedback 14\.00000-21\.00000: Well done\./],
      ['random slots draw from the restored pool', /slot 5 page 4 maxmark 1 RANDOM from 'Revision pool' \(3 questions, context level 70\)/],
      ['questions in the quiz context, with ID number, hint and tag', /'Photosynthesis organelle' idnumber=CB-W3-01 category 'Cell biology' context level 70 hints 1 tags: week3/],
      ['image in a question text', /questiontext\/cell\.png \(1420 bytes\)/],
      ['drag and drop background', /bgimage\/dd-background\.png \(2879 bytes\)/],
      ['an editing teacher passes the restore checks', /precheck: passed/],
      ['a student scores full marks', /attempt state finished, sumgrades 7\.00000 of 7\.00000/],
      ['the gradebook shows the pass', /gradebook: 20\.00 of 20\.00000, passed: yes/],
    ],
  },
  {
    name: 'made in Quizby', file: 'app-quiz.mbz', bytes: app.mbz, gradeCases: true,
    checks: [
      ['restores', /restored as course \d+/],
      ['settings arrive', /'Made in Quizby': attempts=2 grademethod=2 behaviour=interactive grade=10\.00000 sumgrades=29\.00000/],
      ['time limit', /timelimit=1800 navmethod=free/],
      ['open, close and a grace period', /timing: open=1767225600 close=1924992000 overdue=graceperiod grace=300/],
      ['the due date, on Moodle 5.3 (4.5 has none)', /due=1893456000/, '503'],
      ['no due date on Moodle 4.5', /due=unsupported/, '405'],
      ['answers not shuffled, each attempt builds on the last, password and delays', /behaviour: shuffleanswers=0 canredo=0 buildonlast=1 password=Quizby delay1=600 delay2=1200/],
      ['review options: right answer only after close, general feedback immediately and after close', /review: attempt=69904 correctness=4368 maxmarks=69904 marks=4368 specific=4368 general=4112 right=16 overall=4368/],
      ['completion: a grade, the pass grade or all attempts used, at least one attempt', /completion: tracking=2 grade=0 pass=1 exhausted=1 minattempts=1/],
      ['a grade item per section', /grade item 'Cells': slots 1,2,3,4,5,6,7,8\s+grade item 'From the shared bank': slots 9,10,11,12,13/],
      ['section headings, the second shuffled', /section from slot 1: 'Cells'\s+section from slot 9: 'From the shared bank' shuffled/],
      ['overall feedback bands', /overall feedback 6\.00000-11\.00000: Passed\.\s+overall feedback 0\.00000-6\.00000: Try again\./],
      ['a question reused from a shared bank', /slot 9 page 4 maxmark 1\n[\s\S]*truefalse 'Cells divide by mitosis\.' idnumber=SH-1 category 'Default for Biology shared'/],
      ['two random draws from the shared pool', /slot 10 page 4 maxmark 1 RANDOM from 'Revision pool' \(4 questions, context level 70\)\s+slot 11 page 4 maxmark 1 RANDOM from 'Revision pool'/],
      ['a random draw filtered by tag keeps its tag', /slot 12 page 5 maxmark 1 RANDOM from 'Revision pool' \(4 questions, context level 70\) tagged cells/],
      ['random short-answer matching', /randomsamatch 'Match the capitals' idnumber=RSM-1 category 'Capitals' context level 70/],
      // the student's draws come from the pool and its subcategory, never the draft
      ['the student draws from the pool and its subcategory', /slot 10: truefalse '(Bacteria have a nucleus|Plant cells have chloroplasts|Mitochondria have their own DNA|Red blood cells have no nucleus|All cells have a cell wall)\.'\s+slot 11: truefalse '(Bacteria have a nucleus|Plant cells have chloroplasts|Mitochondria have their own DNA|Red blood cells have no nucleus|All cells have a cell wall)\.'/],
      ['the tag draw only gives questions with that tag', /slot 12: truefalse '(Bacteria have a nucleus|Plant cells have chloroplasts|Red blood cells have no nucleus|All cells have a cell wall)\.'\s+slot 13: randomsamatch 'Match the capitals'/],
      ['pass grade', /gradepass=6\.00000/],
      ['pages and marks', /slot 1 page 1 maxmark 1\s+slot 2 page 1 maxmark 1\s+slot 3 page 2 maxmark 2\s+slot 4 page 3 maxmark 0\s+slot 5 page 3 maxmark 1\s+slot 6 page 3 maxmark 1\s+slot 7 page 3 maxmark 1\s+slot 8 page 3 maxmark 3/],
      ['multiple choice with ID number and hint', /multichoice 'Organelle' idnumber=BB-1 category 'Default for Made in Quizby' context level 70 hints 1/],
      ['several right answers', /multichoice 'Plant cell parts' idnumber=BB-2/],
      ['true or false', /truefalse 'Animal cell wall' idnumber=BB-3/],
      ['description', /description 'Before you start' idnumber=BB-4/],
      ['short answer', /shortanswer 'Powerhouse' idnumber=BB-5/],
      ['numerical with units', /numerical 'Gravity' idnumber=BB-6/],
      ['matching', /match 'Organelle jobs' idnumber=BB-7/],
      ['essay', /essay 'Osmosis' idnumber=BB-8/],
      // three right answers at 1/3 each: Moodle's raw total is 19.9999999, stored on the attempt as 20.00000 (as for Moodle's own questions)
      ['select missing words', /gapselect 'Select words' idnumber=TX-1/],
      ['drag and drop into text', /ddwtos 'Drag words' idnumber=TX-2/],
      ['ordering', /ordering 'Order mitosis' idnumber=TX-3/],
      ['Cloze, with its parts as Moodle keeps them', /multianswer 'Cloze' idnumber=TX-5/],
      ['drag and drop onto an image, with its picture', /ddimageortext 'Label image' idnumber=IM-1 .*hints 2 files: bgimage\/cell-picture\.png \(2879 bytes\)/],
      ['drag and drop markers, with its picture', /ddmarker 'Mark image' idnumber=IM-2 .*hints 2 files: bgimage\/cell-picture\.png \(2879 bytes\)/],
      ['calculated, with its own wildcards', /calculated 'Perimeter' idnumber=CA-1 .*hints 2 wildcards: ax3, bx3$/m],
      ['simple calculated', /calculatedsimple 'Speed' idnumber=CA-2 .*wildcards: dx3, tx3$/m],
      ['calculated multiple choice', /calculatedmulti 'Square' idnumber=CA-3 .*wildcards: xx3$/m],
      ['Moodle marks the right answers right', /fixed questions, all correct: (23|22\.9999999) of 23, 1 for the teacher to grade/],
      ['an editing teacher passes the restore checks', /precheck: passed/],
      ['a teacher grades the essay', /teacher graded 1 question\(s\) by hand/],
      ['a student scores full marks', /attempt state finished, sumgrades 29\.00000 of 29\.00000/],
      ['the gradebook shows the pass', /gradebook: 10\.00 of 10\.00000, passed: yes/],
    ],
  },
  {
    name: "Moodle's own export, through Quizby", file: 'imported-quiz.mbz', bytes: imported.mbz,
    checks: [
      ['restores', /restored as course \d+/],
      ['marks', /'Moodle's own export': attempts=0 grademethod=1 behaviour=deferredfeedback grade=10\.00000 sumgrades=16\.00000/],
      ['a Cloze question, with its part', /multianswer 'Cloze capital'/],
      ['drag and drop markers, with its picture', /ddmarker 'Mark the cell' .*files: bgimage\/dd-background\.png \(2879 bytes\)/],
      ['multiple choice with its image, ID number, hint and tags', /multichoice 'Image MC' idnumber=ME-1 category 'Exported by Moodle' context level 70 hints 1 tags: cells, images files: questiontext\/cell\.png \(1420 bytes\)/],
      ['several right answers', /multichoice 'Several right'/],
      ['true or false', /truefalse 'TF'/],
      ['short answer', /shortanswer 'Powerhouse'/],
      ['numerical with units', /numerical 'Gravity'/],
      ['matching', /match 'Match organelles'/],
      ['essay', /essay 'Explain osmosis'/],
      ['description', /description 'Read this'/],
      ['drag and drop onto an image, with its background', /ddimageortext 'Label the cell'.*bgimage\/dd-background\.png \(2879 bytes\)/],
      ['calculated, with its wildcards', /calculated 'Rectangle perimeter' .*hints 1 wildcards: ax3, bx3$/m],
      ['simple calculated', /calculatedsimple 'Car speed' .*wildcards: dx3, tx3$/m],
      ['calculated multiple choice', /calculatedmulti 'Square of x' .*wildcards: xx3$/m],
      ['Moodle marks the right answers right', /fixed questions, all correct: 13 of 13, 1 for the teacher to grade/],
      ['a student scores full marks', /attempt state finished, sumgrades 16\.00000 of 16\.00000/],
      ['the gradebook shows the pass', /gradebook: 10\.00 of 10\.00000, passed: yes/],
    ],
  },
];

/**
 * Pass 8: the same prescribed answers, graded by Moodle (in the course the quiz was restored to) and by Quizby's
 * preview engine. Every mark must match to 5 decimals.
 */
function compareGrading(restoreOutput: string, v: string): number {
  const course = restoreOutput.match(/restored as course (\d+)/)?.[1];
  if (!course) { console.log('  FAIL grading: no course to grade in'); return 1; }
  const file = join(outDir, 'grading-cases.json');
  writeFileSync(file, JSON.stringify(CASES));
  const moodle = new Map([...run('grade_cases.sh', course, linuxPath(file), v).matchAll(/^case (\S+): (\S+) (\S+)$/gm)].map((m) => [m[1], { fraction: m[2], state: m[3] }]));
  const STATE: Record<string, string> = { right: 'gradedright', partial: 'gradedpartial', wrong: 'gradedwrong', notanswered: 'gaveup', needsgrading: 'needsgrading' };
  let bad = 0;
  for (const c of CASES) {
    const q = app.contents[c.question];
    const g = gradeTries(q, c.tries.map((a) => toResponse(q, a, c.variant)), c.behaviour);
    const ours = g.fraction;
    const m = moodle.get(c.id);
    const theirs = m?.fraction;
    // no mark (Moodle's "Not answered") must be no mark on both sides
    const same = theirs !== undefined && (theirs === 'null' ? ours === null : ours !== null && Math.abs(Number(theirs) - ours) < 0.00001);
    // and the same state: right, partly right, wrong or not answered
    const sameState = m?.state === STATE[g.state];
    if (!same || !sameState) { bad++; console.log(`  FAIL grading ${c.id}: Moodle ${theirs ?? 'nothing'} ${m?.state ?? ''}, Quizby ${ours} ${STATE[g.state]}`); }
  }
  console.log(`  ${bad ? 'FAIL' : 'ok  '} Quizby grades ${CASES.length} prescribed answers as Moodle does${bad ? ` (${bad} differ)` : ''}`);
  return bad;
}

let failed = 0;
for (const fx of fixtures) {
  const file = join(outDir, fx.file);
  writeFileSync(file, fx.bytes);
  for (const v of versions) {
    const out = run('restore_check.sh', linuxPath(file), v) + run('teacher_student.sh', linuxPath(file), v);
    console.log(`${fx.name} on Moodle ${v}`);
    let here = 0;
    for (const [name, re, only] of fx.checks) {
      if (only && only !== v) continue;
      const ok = re.test(out);
      if (!ok) here++;
      console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`);
    }
    if (here) console.log(out);
    failed += here;
    if (fx.gradeCases) failed += compareGrading(out, v);
  }
}
if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log('All Moodle checks passed.');
