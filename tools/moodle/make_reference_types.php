<?php
// Pass 4: a reference quiz with the rest of the everyday types: short answer, numerical (with units),
// matching, essay and description, imported from Moodle XML into the quiz's own context, then backed up.
// quizby copies the layout Moodle writes for these.
//   php quizby/make_reference_types.php /tmp/reference-types.mbz

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');
require_once($CFG->dirroot . '/backup/util/includes/backup_includes.php');

$out = $argv[1] ?? '/tmp/reference-types.mbz';
$admin = get_admin();
\core\session\manager::set_user($admin);
$gen = new testing_data_generator();
$qgen = $gen->get_plugin_generator('core_question');

$course = $gen->create_course(['fullname' => 'quizby types reference', 'shortname' => 'quizby-types-' . time()]);
$quiz = $gen->create_module('quiz', ['course' => $course->id, 'name' => 'Types reference quiz', 'questionsperpage' => 0,
    'grade' => 10, 'sumgrades' => 0, 'preferredbehaviour' => 'deferredfeedback']);
$cm = get_coursemodule_from_instance('quiz', $quiz->id, $course->id, false, MUST_EXIST);
$context = context_module::instance($cm->id);
$main = $qgen->create_question_category(['contextid' => $context->id, 'name' => 'Main']);

$xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="description">
    <name><text>Intro text</text></name>
    <questiontext format="html"><text><![CDATA[<p>Read this before you start.</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback>
    <defaultgrade>0</defaultgrade><penalty>0</penalty><hidden>0</hidden>
  </question>
  <question type="shortanswer">
    <name><text>Powerhouse</text></name>
    <questiontext format="html"><text><![CDATA[<p>Which organelle is the powerhouse of the cell?</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback>
    <defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <usecase>0</usecase>
    <answer fraction="100" format="moodle_auto_format"><text>mitochondrion</text><feedback format="html"><text>Yes.</text></feedback></answer>
    <answer fraction="100" format="moodle_auto_format"><text>mitochondria</text><feedback format="html"><text></text></feedback></answer>
    <answer fraction="0" format="moodle_auto_format"><text>*</text><feedback format="html"><text>No.</text></feedback></answer>
  </question>
  <question type="numerical">
    <name><text>Gravity</text></name>
    <questiontext format="html"><text><![CDATA[<p>What is g on Earth?</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback>
    <defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <answer fraction="100" format="moodle_auto_format"><text>9.81</text><feedback format="html"><text>Right.</text></feedback><tolerance>0.05</tolerance></answer>
    <answer fraction="50" format="moodle_auto_format"><text>10</text><feedback format="html"><text>Close.</text></feedback><tolerance>0</tolerance></answer>
    <units><unit><multiplier>1</multiplier><unit_name>m/s²</unit_name></unit><unit><multiplier>100</multiplier><unit_name>cm/s²</unit_name></unit></units>
    <unitgradingtype>1</unitgradingtype><unitpenalty>0.1000000</unitpenalty><showunits>0</showunits><unitsleft>0</unitsleft>
  </question>
  <question type="match">
    <name><text>Match organelles</text></name>
    <questiontext format="html"><text><![CDATA[<p>Match each organelle to its job.</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback>
    <defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <shuffleanswers>true</shuffleanswers>
    <correctfeedback format="html"><text>Right.</text></correctfeedback>
    <partiallycorrectfeedback format="html"><text>Partly.</text></partiallycorrectfeedback>
    <incorrectfeedback format="html"><text>Not quite.</text></incorrectfeedback>
    <shownumcorrect/>
    <subquestion format="html"><text><![CDATA[<p>Nucleus</p>]]></text><answer><text>Holds the DNA</text></answer></subquestion>
    <subquestion format="html"><text><![CDATA[<p>Ribosome</p>]]></text><answer><text>Makes proteins</text></answer></subquestion>
    <subquestion format="html"><text><![CDATA[<p>Chloroplast</p>]]></text><answer><text>Photosynthesis</text></answer></subquestion>
    <subquestion format="html"><text></text><answer><text>Digests food</text></answer></subquestion>
  </question>
  <question type="essay">
    <name><text>Explain osmosis</text></name>
    <questiontext format="html"><text><![CDATA[<p>Explain osmosis in your own words.</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback>
    <defaultgrade>5</defaultgrade><penalty>0</penalty><hidden>0</hidden>
    <responseformat>editor</responseformat><responserequired>1</responserequired><responsefieldlines>10</responsefieldlines>
    <minwordlimit>50</minwordlimit><maxwordlimit>300</maxwordlimit>
    <attachments>0</attachments><attachmentsrequired>0</attachmentsrequired><maxbytes>0</maxbytes><filetypeslist></filetypeslist>
    <graderinfo format="html"><text><![CDATA[<p>Look for water moving across a membrane.</p>]]></text></graderinfo>
    <responsetemplate format="html"><text><![CDATA[<p>Osmosis is …</p>]]></text></responsetemplate>
  </question>
</quiz>
XML;

$path = make_request_directory() . '/import.xml';
file_put_contents($path, $xml);
$f = new qformat_xml();
$f->setCategory($main);
$f->setContexts([$context]);
$f->setCourse($course);
$f->setFilename($path);
$f->setRealfilename('import.xml');
$f->setMatchgrades('error');
$f->setCatfromfile(false);
$f->setContextfromfile(false);
$f->setStoponerror(true);
ob_start();
$ok = $f->importpreprocess() && $f->importprocess() && $f->importpostprocess();
$log = ob_get_clean();
if (!$ok) {
    throw new moodle_exception('import failed: ' . strip_tags($log));
}
foreach (array_values($f->questionids) as $i => $qid) {
    quiz_add_quiz_question($qid, $quiz, 0);
}
\mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->recompute_quiz_sumgrades();

$bc = new backup_controller(backup::TYPE_1ACTIVITY, $cm->id, backup::FORMAT_MOODLE,
    backup::INTERACTIVE_NO, backup::MODE_GENERAL, $admin->id);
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
echo "branch {$CFG->branch}: quiz {$quiz->id}, wrote {$out}\n";
