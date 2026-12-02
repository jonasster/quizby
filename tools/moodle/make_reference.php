<?php
// Pass 0: build a small reference quiz with Moodle's own test data generators, then back up
// just that quiz activity (no user data) to an .mbz, so we can read the layout Moodle writes.
//
// Run inside the webserver container from the Moodle root:
//   php quizby/make_reference.php /tmp/reference.mbz
//
// Test site only: it creates a course, a quiz and questions every time it runs.

define('CLI_SCRIPT', true);

$root = dirname(__DIR__);
require(file_exists($root . '/config.php') ? $root . '/config.php' : dirname($root) . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
require_once($CFG->dirroot . '/backup/util/includes/backup_includes.php');

$out = $argv[1] ?? '/tmp/reference.mbz';
$admin = get_admin();
\core\session\manager::set_user($admin);

$gen = new testing_data_generator();
$qgen = $gen->get_plugin_generator('core_question');

$course = $gen->create_course(['fullname' => 'quizby reference', 'shortname' => 'quizby-ref-' . time()]);
$quiz = $gen->create_module('quiz', [
    'course' => $course->id,
    'name' => 'Reference quiz',
    'intro' => '<p>Made by quizby pass 0.</p>',
    'questionsperpage' => 1,
    'attempts' => 2,
    'grademethod' => QUIZ_GRADEHIGHEST,
    'preferredbehaviour' => 'immediatefeedback',
    'grade' => 10,
    'sumgrades' => 0,
]);
$cm = get_coursemodule_from_instance('quiz', $quiz->id, $course->id, false, MUST_EXIST);

// Moodle 5.0+ keeps a quiz's own questions in the quiz's context; 4.5 uses the course context.
$branch = (int)$CFG->branch;
// QUIZBY_BANK=course puts 4.5's questions in the course bank instead (the 4.5 default).
$bankcontext = ($branch < 500 && getenv('QUIZBY_BANK') === 'course')
    ? context_course::instance($course->id)
    : context_module::instance($cm->id);
$cat = $qgen->create_question_category(['contextid' => $bankcontext->id, 'name' => 'Reference category']);

// The question generator needs PHPUnit, so import two questions from Moodle XML instead.
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');
$xml = <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="multichoice">
    <name><text>Reference MC</text></name>
    <questiontext format="html"><text><![CDATA[<p>Which organelle carries out photosynthesis?</p>]]></text></questiontext>
    <generalfeedback format="html"><text><![CDATA[<p>It happens in the chloroplasts.</p>]]></text></generalfeedback>
    <defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden><idnumber>REF-MC</idnumber>
    <single>true</single><shuffleanswers>true</shuffleanswers><answernumbering>abc</answernumbering>
    <correctfeedback format="html"><text>Right.</text></correctfeedback>
    <partiallycorrectfeedback format="html"><text>Partly.</text></partiallycorrectfeedback>
    <incorrectfeedback format="html"><text>Not quite.</text></incorrectfeedback>
    <answer fraction="100" format="html"><text>Chloroplast</text><feedback format="html"><text>Yes.</text></feedback></answer>
    <answer fraction="0" format="html"><text>Mitochondrion</text><feedback format="html"><text>No.</text></feedback></answer>
    <answer fraction="0" format="html"><text>Ribosome</text><feedback format="html"><text></text></feedback></answer>
  </question>
  <question type="truefalse">
    <name><text>Reference TF</text></name>
    <questiontext format="html"><text><![CDATA[<p>Mitochondria have their own DNA.</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback>
    <defaultgrade>1</defaultgrade><penalty>1</penalty><hidden>0</hidden><idnumber>REF-TF</idnumber>
    <answer fraction="100" format="moodle_auto_format"><text>true</text><feedback format="html"><text>Yes.</text></feedback></answer>
    <answer fraction="0" format="moodle_auto_format"><text>false</text><feedback format="html"><text>They do.</text></feedback></answer>
  </question>
</quiz>
XML;
$xmlpath = make_request_directory() . '/reference.xml';
file_put_contents($xmlpath, $xml);
$qformat = new qformat_xml();
$qformat->setCategory($cat);
$qformat->setContexts([$bankcontext]);
$qformat->setCourse($course);
$qformat->setFilename($xmlpath);
$qformat->setRealfilename('reference.xml');
$qformat->setMatchgrades('error');
$qformat->setCatfromfile(false);
$qformat->setContextfromfile(false);
$qformat->setStoponerror(true);
ob_start();
$ok = $qformat->importpreprocess() && $qformat->importprocess() && $qformat->importpostprocess();
ob_end_clean();
if (!$ok || count($qformat->questionids) !== 2) {
    throw new moodle_exception('Question import failed');
}
foreach (array_values($qformat->questionids) as $i => $qid) {
    quiz_add_quiz_question($qid, $quiz, $i + 1);
}
\mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->recompute_quiz_sumgrades();

$bc = new backup_controller(backup::TYPE_1ACTIVITY, $cm->id, backup::FORMAT_MOODLE,
    backup::INTERACTIVE_NO, backup::MODE_GENERAL, $admin->id);
$plan = $bc->get_plan();
foreach (['users', 'role_assignments', 'comments', 'badges', 'logs', 'grade_histories'] as $name) {
    if ($plan->setting_exists($name)) {
        $setting = $plan->get_setting($name);
        if ($setting->get_status() === base_setting::NOT_LOCKED) {
            $setting->set_value(false);
        }
    }
}
$bc->execute_plan();
$file = $bc->get_results()['backup_destination'];
$file->copy_content_to($out);
$bc->destroy();

echo "branch {$CFG->branch} release {$CFG->release}\n";
echo "course {$course->id} quiz {$quiz->id} cm {$cm->id} category {$cat->id} context {$bankcontext->id}\n";
echo "wrote {$out}\n";
