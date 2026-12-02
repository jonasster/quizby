<?php
// Pass 11: reference for the calculated types (calculated, simple calculated, calculated multichoice). Moodle makes
// them by importing Moodle XML written here; its own export and backup of them show its layout.
//   php quizby/make_reference_calc.php /tmp/reference-calc.mbz /tmp/reference-calc.xml

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');
require_once($CFG->dirroot . '/backup/util/includes/backup_includes.php');

$out = $argv[1] ?? '/tmp/reference-calc.mbz';
$xmlout = $argv[2] ?? '/tmp/reference-calc.xml';
$admin = get_admin();
\core\session\manager::set_user($admin);
$gen = new testing_data_generator();
$course = $gen->create_course(['fullname' => 'Quizby calculated reference', 'shortname' => 'quizby-calc-' . time()]);
$quiz = $gen->create_module('quiz', ['course' => $course->id, 'name' => 'Calculated reference quiz', 'questionsperpage' => 0, 'grade' => 10, 'sumgrades' => 0]);
$cm = get_coursemodule_from_instance('quiz', $quiz->id, $course->id, false, MUST_EXIST);
$context = context_module::instance($cm->id);
$cat = $gen->get_plugin_generator('core_question')->create_question_category(['contextid' => $context->id, 'name' => 'Main']);

$common = '<generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>';
$ds = function (string $name, string $status, array $values, string $min = '1', string $max = '10', int $decimals = 1): string {
    $items = '';
    foreach ($values as $i => $v) { $items .= '<dataset_item><number>' . ($i + 1) . '</number><value>' . $v . '</value></dataset_item>'; }
    return "<dataset_definition><status><text>{$status}</text></status><name><text>{$name}</text></name><type>calculated</type>"
        . "<distribution><text>uniform</text></distribution><minimum><text>{$min}</text></minimum><maximum><text>{$max}</text></maximum>"
        . "<decimals><text>{$decimals}</text></decimals><itemcount>" . count($values) . "</itemcount><dataset_items>{$items}</dataset_items>"
        . "<number_of_items>" . count($values) . "</number_of_items></dataset_definition>";
};
$units = '<units><unit><multiplier>1</multiplier><unit_name>cm</unit_name></unit></units><unitgradingtype>0</unitgradingtype><unitpenalty>0.1000000</unitpenalty><showunits>3</showunits><unitsleft>0</unitsleft>';
$fb = '<correctfeedback format="html"><text>Right.</text></correctfeedback><partiallycorrectfeedback format="html"><text>Partly.</text></partiallycorrectfeedback><incorrectfeedback format="html"><text>No.</text></incorrectfeedback><shownumcorrect/>';
$xml = '<?xml version="1.0" encoding="UTF-8"?><quiz>'
  . '<question type="calculated"><name><text>Perimeter</text></name>'
  . '<questiontext format="html"><text><![CDATA[<p>A rectangle is {a} cm by {b} cm. What is its perimeter?</p>]]></text></questiontext>' . $common
  . '<synchronize>0</synchronize><single>0</single><answernumbering>abc</answernumbering><shuffleanswers>1</shuffleanswers>'
  . '<answer fraction="100"><text>2*({a}+{b})</text><tolerance>0.01</tolerance><tolerancetype>1</tolerancetype><correctanswerformat>1</correctanswerformat><correctanswerlength>2</correctanswerlength><feedback format="html"><text>Yes.</text></feedback></answer>'
  . '<answer fraction="50"><text>{a}+{b}</text><tolerance>0.01</tolerance><tolerancetype>1</tolerancetype><correctanswerformat>1</correctanswerformat><correctanswerlength>2</correctanswerlength><feedback format="html"><text>Half of it.</text></feedback></answer>'
  . $units . '<dataset_definitions>' . $ds('a', 'private', ['2.5', '7.1', '4.0']) . $ds('b', 'shared', ['3.2', '1.9', '8.8']) . '</dataset_definitions>'
  . '<hint format="html"><text>Add all four sides.</text></hint></question>'
  . '<question type="calculatedsimple"><name><text>Speed</text></name>'
  . '<questiontext format="html"><text><![CDATA[<p>A car drives {d} km in {t} hours. How fast, in km/h?</p>]]></text></questiontext>' . $common
  . '<synchronize>0</synchronize><single>0</single><answernumbering>abc</answernumbering><shuffleanswers>1</shuffleanswers>'
  . '<answer fraction="100"><text>{d}/{t}</text><tolerance>2</tolerance><tolerancetype>2</tolerancetype><correctanswerformat>2</correctanswerformat><correctanswerlength>3</correctanswerlength><feedback format="html"><text></text></feedback></answer>'
  . '<unitgradingtype>0</unitgradingtype><unitpenalty>0.1000000</unitpenalty><showunits>3</showunits><unitsleft>0</unitsleft>'
  . '<dataset_definitions>' . $ds('d', 'private', ['120', '95', '210'], '50', '250', 0) . $ds('t', 'private', ['1.5', '2.0', '3.5'], '1', '4', 1) . '</dataset_definitions></question>'
  . '<question type="calculatedmulti"><name><text>Square</text></name>'
  . '<questiontext format="html"><text><![CDATA[<p>What is {x} squared?</p>]]></text></questiontext>' . $common
  . '<synchronize>0</synchronize><single>1</single><answernumbering>abc</answernumbering><shuffleanswers>1</shuffleanswers>' . $fb
  . '<answer fraction="100"><text>{={x}*{x}}</text><tolerance>0.01</tolerance><tolerancetype>1</tolerancetype><correctanswerformat>1</correctanswerformat><correctanswerlength>2</correctanswerlength><feedback format="html"><text>Yes.</text></feedback></answer>'
  . '<answer fraction="0"><text>{={x}*2}</text><tolerance>0.01</tolerance><tolerancetype>1</tolerancetype><correctanswerformat>1</correctanswerformat><correctanswerlength>2</correctanswerlength><feedback format="html"><text>That doubles it.</text></feedback></answer>'
  . '<answer fraction="0"><text>{={x}+{x}+1}</text><tolerance>0.01</tolerance><tolerancetype>1</tolerancetype><correctanswerformat>1</correctanswerformat><correctanswerlength>2</correctanswerlength><feedback format="html"><text></text></feedback></answer>'
  . '<dataset_definitions>' . $ds('x', 'private', ['3', '4', '5'], '2', '9', 0) . '</dataset_definitions></question>'
  . '</quiz>';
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
$e->setFilename('reference-calc');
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
