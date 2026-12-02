<?php
// Pass 9: reference for text-gap and ordering questions: select missing words, drag and drop into text, ordering,
// and embedded answers (Cloze), imported from Moodle XML into a quiz's own context. Writes the quiz backup and
// Moodle's own XML export of the same questions, so quizby can copy both formats.
//   php quizby/make_reference_text.php /tmp/reference-text.mbz /tmp/reference-text.xml

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');
require_once($CFG->dirroot . '/backup/util/includes/backup_includes.php');

$out = $argv[1] ?? '/tmp/reference-text.mbz';
$xmlout = $argv[2] ?? '/tmp/reference-text.xml';
$admin = get_admin();
\core\session\manager::set_user($admin);
$gen = new testing_data_generator();
$course = $gen->create_course(['fullname' => 'quizby text reference', 'shortname' => 'quizby-text-' . time()]);
$quiz = $gen->create_module('quiz', ['course' => $course->id, 'name' => 'Text reference quiz', 'questionsperpage' => 0, 'grade' => 10, 'sumgrades' => 0]);
$cm = get_coursemodule_from_instance('quiz', $quiz->id, $course->id, false, MUST_EXIST);
$context = context_module::instance($cm->id);
$cat = $gen->get_plugin_generator('core_question')->create_question_category(['contextid' => $context->id, 'name' => 'Main']);

$common = '<generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>'
    . '<correctfeedback format="html"><text>Right.</text></correctfeedback><partiallycorrectfeedback format="html"><text>Partly.</text></partiallycorrectfeedback>'
    . '<incorrectfeedback format="html"><text>No.</text></incorrectfeedback><shownumcorrect/>';
$xml = <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="gapselect">
    <name><text>Select words</text></name>
    <questiontext format="html"><text><![CDATA[<p>The [[1]] holds the DNA and the [[2]] makes proteins.</p>]]></text></questiontext>
    {$common}<shuffleanswers>1</shuffleanswers>
    <selectoption><text>nucleus</text><group>1</group></selectoption>
    <selectoption><text>ribosome</text><group>1</group></selectoption>
    <selectoption><text>vacuole</text><group>1</group></selectoption>
  </question>
  <question type="ddwtos">
    <name><text>Drag words</text></name>
    <questiontext format="html"><text><![CDATA[<p>Plants make sugar by [[1]] in their [[2]].</p>]]></text></questiontext>
    {$common}<shuffleanswers>1</shuffleanswers>
    <dragbox><text>photosynthesis</text><group>1</group></dragbox>
    <dragbox><text>chloroplasts</text><group>2</group></dragbox>
    <dragbox><text>respiration</text><group>1</group><infinite/></dragbox>
  </question>
  <question type="ordering">
    <name><text>Order mitosis</text></name>
    <questiontext format="html"><text><![CDATA[<p>Put the phases of mitosis in order.</p>]]></text></questiontext>
    {$common}
    <layouttype>VERTICAL</layouttype><selecttype>ALL</selecttype><selectcount>0</selectcount>
    <gradingtype>ABSOLUTE_POSITION</gradingtype><showgrading>SHOW</showgrading><numberingstyle>none</numberingstyle>
    <answer fraction="1" format="html"><text>Prophase</text></answer>
    <answer fraction="2" format="html"><text>Metaphase</text></answer>
    <answer fraction="3" format="html"><text>Anaphase</text></answer>
    <answer fraction="4" format="html"><text>Telophase</text></answer>
  </question>
  <question type="cloze">
    <name><text>Cloze</text></name>
    <questiontext format="html"><text><![CDATA[<p>The capital of Denmark is {1:SHORTANSWER:=Copenhagen~%50%Kobenhavn#Nearly}. Cells keep DNA in the {2:MULTICHOICE:=nucleus#Yes~ribosome#No~vacuole}. g is {1:NUMERICAL:=9.81:0.05~%50%10:0} m/s².</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><penalty>0.3333333</penalty><hidden>0</hidden>
  </question>
</quiz>
XML;
$path = make_request_directory() . '/import.xml';
file_put_contents($path, $xml);
$f = new qformat_xml();
$f->setCategory($cat);
$f->setContexts([$context]);
$f->setCourse($course);
$f->setFilename($path);
$f->setRealfilename('import.xml');
$f->setMatchgrades('nearest');
$f->setCatfromfile(false);
$f->setContextfromfile(false);
$f->setStoponerror(true);
ob_start();
$ok = $f->importpreprocess() && $f->importprocess() && $f->importpostprocess();
$log = ob_get_clean();
if (!$ok) {
    throw new moodle_exception('import failed: ' . strip_tags($log));
}
foreach (array_values($f->questionids) as $qid) {
    if ($DB->get_field('question', 'parent', ['id' => $qid]) == 0) {
        quiz_add_quiz_question($qid, $quiz, 0);
    }
}
\mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->recompute_quiz_sumgrades();

$e = new qformat_xml();
$e->setContexts([$context]);
$e->setCategory($cat);
$e->setCourse($course);
$e->setCattofile(false);
$e->setContexttofile(false);
$e->setFilename('reference-text');
$e->exportpreprocess();
file_put_contents($xmlout, $e->exportprocess());

$bc = new backup_controller(backup::TYPE_1ACTIVITY, $cm->id, backup::FORMAT_MOODLE, backup::INTERACTIVE_NO, backup::MODE_GENERAL, $admin->id);
foreach (['users', 'role_assignments', 'comments', 'badges', 'logs', 'grade_histories'] as $name) {
    if ($bc->get_plan()->setting_exists($name)) {
        $s = $bc->get_plan()->get_setting($name);
        if ($s->get_status() === base_setting::NOT_LOCKED) {
            $s->set_value(false);
        }
    }
}
$bc->execute_plan();
$bc->get_results()['backup_destination']->copy_content_to($out);
$bc->destroy();
echo "branch {$CFG->branch}: quiz {$quiz->id}, wrote {$out} and {$xmlout}\n";
