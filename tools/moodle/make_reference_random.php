<?php
// Pass 5: a reference quiz with a random slot filtered by tag, and a random short-answer matching question,
// in the quiz's own context, backed up. quizby copies the layout Moodle writes for these.
//   php quizby/make_reference_random.php /tmp/reference-random.mbz

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');
require_once($CFG->dirroot . '/backup/util/includes/backup_includes.php');

$out = $argv[1] ?? '/tmp/reference-random.mbz';
$admin = get_admin();
\core\session\manager::set_user($admin);
$gen = new testing_data_generator();
$qgen = $gen->get_plugin_generator('core_question');

$course = $gen->create_course(['fullname' => 'quizby random reference', 'shortname' => 'quizby-random-' . time()]);
$quiz = $gen->create_module('quiz', ['course' => $course->id, 'name' => 'Random reference quiz', 'questionsperpage' => 0,
    'grade' => 10, 'sumgrades' => 0, 'preferredbehaviour' => 'deferredfeedback']);
$cm = get_coursemodule_from_instance('quiz', $quiz->id, $course->id, false, MUST_EXIST);
$context = context_module::instance($cm->id);
$pool = $qgen->create_question_category(['contextid' => $context->id, 'name' => 'Pool']);

$sa = function (string $name, string $q, string $a, string $tag) {
    return "<question type=\"shortanswer\"><name><text>{$name}</text></name>"
        . "<questiontext format=\"html\"><text><![CDATA[<p>{$q}</p>]]></text></questiontext>"
        . "<generalfeedback format=\"html\"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>"
        . "<usecase>0</usecase><answer fraction=\"100\" format=\"moodle_auto_format\"><text>{$a}</text><feedback format=\"html\"><text></text></feedback></answer>"
        . "<tags><tag><text>{$tag}</text></tag></tags></question>";
};
$xml = '<?xml version="1.0" encoding="UTF-8"?><quiz>'
    . $sa('Capital of Denmark', 'Capital of Denmark?', 'Copenhagen', 'capitals')
    . $sa('Capital of Norway', 'Capital of Norway?', 'Oslo', 'capitals')
    . $sa('Capital of Sweden', 'Capital of Sweden?', 'Stockholm', 'capitals')
    . $sa('Longest river', 'Longest river in Europe?', 'Volga', 'rivers')
    . '<question type="randomsamatch"><name><text>Match the capitals</text></name>'
    . '<questiontext format="html"><text><![CDATA[<p>Match each question to its answer.</p>]]></text></questiontext>'
    . '<generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>'
    . '<correctfeedback format="html"><text>Right.</text></correctfeedback><partiallycorrectfeedback format="html"><text>Partly.</text></partiallycorrectfeedback>'
    . '<incorrectfeedback format="html"><text>No.</text></incorrectfeedback><shownumcorrect/>'
    . '<choose>3</choose><subcats>0</subcats></question>'
    . '</quiz>';

$path = make_request_directory() . '/import.xml';
file_put_contents($path, $xml);
$f = new qformat_xml();
$f->setCategory($pool);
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
// the random matching question in slot 1
$rsm = $DB->get_field('question', 'id', ['name' => 'Match the capitals', 'qtype' => 'randomsamatch'], MUST_EXIST);
quiz_add_quiz_question($rsm, $quiz, 1);

// a random slot from Pool, only questions tagged "capitals"
$tag = core_tag_tag::get_by_name(core_tag_collection::get_default(), 'capitals', '*', MUST_EXIST);
$quizobj = \mod_quiz\quiz_settings::create($quiz->id);
$filter = ['filter' => [
    'category' => ['jointype' => \core_question\local\bank\condition::JOINTYPE_DEFAULT, 'values' => [$pool->id], 'filteroptions' => ['includesubcategories' => false]],
    'qtagids' => ['jointype' => \core_question\local\bank\condition::JOINTYPE_DEFAULT, 'values' => [$tag->id]],
]];
\mod_quiz\structure::create_for_quiz($quizobj)->add_random_questions(2, 1, $filter);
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
echo "branch {$CFG->branch}: quiz {$quiz->id}, tag {$tag->id}, wrote {$out}\n";
