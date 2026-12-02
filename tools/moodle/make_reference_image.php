<?php
// Pass 10: reference for image questions: drag and drop onto an image (text labels) and drag and drop markers,
// imported from Moodle XML into a quiz's own context. Writes the quiz backup and Moodle's own XML export.
//   php quizby/make_reference_image.php /tmp/reference-image.mbz /tmp/reference-image.xml

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');
require_once($CFG->dirroot . '/backup/util/includes/backup_includes.php');

$out = $argv[1] ?? '/tmp/reference-image.mbz';
$xmlout = $argv[2] ?? '/tmp/reference-image.xml';
$admin = get_admin();
\core\session\manager::set_user($admin);
$gen = new testing_data_generator();
$course = $gen->create_course(['fullname' => 'Quizby image reference', 'shortname' => 'quizby-image-' . time()]);
$quiz = $gen->create_module('quiz', ['course' => $course->id, 'name' => 'Image reference quiz', 'questionsperpage' => 0, 'grade' => 10, 'sumgrades' => 0]);
$cm = get_coursemodule_from_instance('quiz', $quiz->id, $course->id, false, MUST_EXIST);
$context = context_module::instance($cm->id);
$cat = $gen->get_plugin_generator('core_question')->create_question_category(['contextid' => $context->id, 'name' => 'Main']);

$bg = base64_encode(file_get_contents(__DIR__ . '/assets/dd-background.png'));
$common = '<generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>'
    . '<correctfeedback format="html"><text>Right.</text></correctfeedback><partiallycorrectfeedback format="html"><text>Partly.</text></partiallycorrectfeedback>'
    . '<incorrectfeedback format="html"><text>No.</text></incorrectfeedback><shownumcorrect/>';
$xml = <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="ddimageortext">
    <name><text>Label it</text></name>
    <questiontext format="html"><text><![CDATA[<p>Drag the labels onto the picture.</p>]]></text></questiontext>
    {$common}<shuffleanswers/>
    <file name="dd-background.png" path="/" encoding="base64">{$bg}</file>
    <drag><no>1</no><text>Nucleus</text><draggroup>1</draggroup></drag>
    <drag><no>2</no><text>Membrane</text><draggroup>1</draggroup><infinite/></drag>
    <drop><text>centre</text><no>1</no><choice>1</choice><xleft>150</xleft><ytop>100</ytop></drop>
    <drop><text>edge</text><no>2</no><choice>2</choice><xleft>20</xleft><ytop>20</ytop></drop>
    <hint format="html"><text>Look at the middle.</text><shownumcorrect/><clearwrong/></hint>
  </question>
  <question type="ddmarker">
    <name><text>Mark it</text></name>
    <questiontext format="html"><text><![CDATA[<p>Put the markers on the parts.</p>]]></text></questiontext>
    {$common}<shuffleanswers/><showmisplaced/>
    <file name="dd-background.png" path="/" encoding="base64">{$bg}</file>
    <drag><no>1</no><text>Nucleus</text><noofdrags>1</noofdrags></drag>
    <drag><no>2</no><text>Wall</text><infinite/><noofdrags>0</noofdrags></drag>
    <drag><no>3</no><text>Spare</text><noofdrags>2</noofdrags></drag>
    <drop><no>1</no><shape>circle</shape><coords>200,130;40</coords><choice>1</choice></drop>
    <drop><no>2</no><shape>rectangle</shape><coords>0,0;400,20</coords><choice>2</choice></drop>
    <drop><no>3</no><shape>polygon</shape><coords>0,240;40,260;0,260</coords><choice>2</choice></drop>
    <hint format="html"><text>Try the middle.</text><shownumcorrect/><clearwrong/><options>1</options></hint>
    <hint format="html"><text>Last try.</text></hint>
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
    quiz_add_quiz_question($qid, $quiz, 0);
}
\mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->recompute_quiz_sumgrades();

$e = new qformat_xml();
$e->setContexts([$context]);
$e->setCategory($cat);
$e->setCourse($course);
$e->setCattofile(false);
$e->setContexttofile(false);
$e->setFilename('reference-image');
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
