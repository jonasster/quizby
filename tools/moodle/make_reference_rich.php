<?php
// Pass 0: a richer reference quiz. Multiple choice with an image in the question text, drag and drop
// onto an image, and one random question drawn from a pool category. Questions live in the quiz's context.
//   php quizby/make_reference_rich.php /tmp/reference-rich.mbz
// Reads the images from quizby/assets/ next to this script.

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');
require_once($CFG->dirroot . '/backup/util/includes/backup_includes.php');

$out = $argv[1] ?? '/tmp/reference-rich.mbz';
$admin = get_admin();
\core\session\manager::set_user($admin);
$gen = new testing_data_generator();
$qgen = $gen->get_plugin_generator('core_question');

$course = $gen->create_course(['fullname' => 'quizby rich reference', 'shortname' => 'quizby-rich-' . time()]);
$quiz = $gen->create_module('quiz', ['course' => $course->id, 'name' => 'Rich reference quiz', 'questionsperpage' => 1,
    'grade' => 10, 'sumgrades' => 0, 'preferredbehaviour' => 'deferredfeedback']);
$cm = get_coursemodule_from_instance('quiz', $quiz->id, $course->id, false, MUST_EXIST);
$context = context_module::instance($cm->id);
$main = $qgen->create_question_category(['contextid' => $context->id, 'name' => 'Main']);
$pool = $qgen->create_question_category(['contextid' => $context->id, 'name' => 'Random pool']);

$cell = base64_encode(file_get_contents(__DIR__ . '/assets/cell.png'));
$bg = base64_encode(file_get_contents(__DIR__ . '/assets/dd-background.png'));

$mainxml = <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="multichoice">
    <name><text>Image MC</text></name>
    <questiontext format="html"><text><![CDATA[<p>What is the orange part?</p><p><img src="@@PLUGINFILE@@/cell.png" alt="A cell with an orange centre" width="240" height="140"></p>]]></text>
      <file name="cell.png" path="/" encoding="base64">{$cell}</file></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback>
    <defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <single>true</single><shuffleanswers>true</shuffleanswers><answernumbering>abc</answernumbering>
    <answer fraction="100" format="html"><text>Nucleus</text><feedback format="html"><text></text></feedback></answer>
    <answer fraction="0" format="html"><text>Cell wall</text><feedback format="html"><text></text></feedback></answer>
  </question>
  <question type="ddimageortext">
    <name><text>Label the cell</text></name>
    <questiontext format="html"><text><![CDATA[<p>Drag the labels onto the picture.</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback>
    <defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <shuffleanswers/>
    <correctfeedback format="html"><text>Right.</text></correctfeedback>
    <partiallycorrectfeedback format="html"><text>Partly.</text></partiallycorrectfeedback>
    <incorrectfeedback format="html"><text>Not quite.</text></incorrectfeedback>
    <file name="dd-background.png" path="/" encoding="base64">{$bg}</file>
    <drag><no>1</no><text>Nucleus</text><draggroup>1</draggroup></drag>
    <drag><no>2</no><text>Membrane</text><draggroup>1</draggroup></drag>
    <drop><text>centre</text><no>1</no><choice>1</choice><xleft>175</xleft><ytop>115</ytop></drop>
    <drop><text>edge</text><no>2</no><choice>2</choice><xleft>40</xleft><ytop>115</ytop></drop>
  </question>
</quiz>
XML;

$poolxml = '<?xml version="1.0" encoding="UTF-8"?><quiz>';
foreach (['Cells have a nucleus.', 'Bacteria have mitochondria.', 'Plants have cell walls.'] as $i => $t) {
    $right = $i === 1 ? 'false' : 'true';
    $poolxml .= "<question type=\"truefalse\"><name><text>Pool TF " . ($i + 1) . "</text></name>"
        . "<questiontext format=\"html\"><text>{$t}</text></questiontext><generalfeedback format=\"html\"><text></text></generalfeedback>"
        . "<defaultgrade>1</defaultgrade><penalty>1</penalty><hidden>0</hidden>"
        . "<answer fraction=\"" . ($right === 'true' ? 100 : 0) . "\"><text>true</text><feedback><text></text></feedback></answer>"
        . "<answer fraction=\"" . ($right === 'false' ? 100 : 0) . "\"><text>false</text><feedback><text></text></feedback></answer></question>";
}
$poolxml .= '</quiz>';

function quizby_import(string $xml, $cat, $context, $course): array {
    $path = make_request_directory() . '/import.xml';
    file_put_contents($path, $xml);
    $f = new qformat_xml();
    $f->setCategory($cat);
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
    return array_values($f->questionids);
}

$ids = quizby_import($mainxml, $main, $context, $course);
quizby_import($poolxml, $pool, $context, $course);
foreach ($ids as $i => $qid) {
    quiz_add_quiz_question($qid, $quiz, $i + 1);
}
$quizobj = \mod_quiz\quiz_settings::create($quiz->id);
$filter = ['filter' => ['category' => ['jointype' => \core_question\local\bank\condition::JOINTYPE_DEFAULT,
    'values' => [$pool->id], 'filteroptions' => ['includesubcategories' => false]]]];
\mod_quiz\structure::create_for_quiz($quizobj)->add_random_questions(3, 1, $filter);
$quizobj->get_grade_calculator()->recompute_quiz_sumgrades();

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
