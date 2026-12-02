<?php
// Pass 6: a reference quiz with every setting quizby writes set to something other than the default:
// timing with a grace period, password, delays, completion rules, two sections (one shuffled) and a
// grade item per section (Moodle 4.4+). Backed up so quizby can copy the layout.
//   php quizby/make_reference_settings.php /tmp/reference-settings.mbz

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
require_once($CFG->dirroot . '/backup/util/includes/backup_includes.php');

$out = $argv[1] ?? '/tmp/reference-settings.mbz';
$admin = get_admin();
\core\session\manager::set_user($admin);
$gen = new testing_data_generator();
$qgen = $gen->get_plugin_generator('core_question');

$course = $gen->create_course(['fullname' => 'quizby settings reference', 'shortname' => 'quizby-settings-' . time(), 'enablecompletion' => 1]);
$quiz = $gen->create_module('quiz', [
    'course' => $course->id, 'name' => 'Settings reference quiz', 'questionsperpage' => 0, 'grade' => 10, 'sumgrades' => 0,
    'timeopen' => 1798761600, 'timeclose' => 1799366400, 'timelimit' => 1200, 'overduehandling' => 'graceperiod', 'graceperiod' => 600,
    'attempts' => 2, 'grademethod' => 2, 'preferredbehaviour' => 'interactive',
    'password' => 'secret', 'delay1' => 3600, 'delay2' => 7200,
    'completion' => COMPLETION_TRACKING_AUTOMATIC, 'completionusegrade' => 1, 'completionpassgrade' => 1,
    'completionattemptsexhausted' => 0, 'completionminattempts' => 2, 'gradepass' => 5,
]);
$cm = get_coursemodule_from_instance('quiz', $quiz->id, $course->id, false, MUST_EXIST);
$context = context_module::instance($cm->id);
$cat = $qgen->create_question_category(['contextid' => $context->id, 'name' => 'Main']);
// questions come in through Moodle XML: the question generator needs PHPUnit
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');
$xml = '<?xml version="1.0" encoding="UTF-8"?><quiz>';
foreach ([1, 2, 3, 4] as $i) {
    $xml .= "<question type=\"truefalse\"><name><text>TF {$i}</text></name><questiontext format=\"html\"><text>Statement {$i}</text></questiontext>"
        . '<generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>1</penalty><hidden>0</hidden>'
        . '<answer fraction="100"><text>true</text><feedback><text></text></feedback></answer><answer fraction="0"><text>false</text><feedback><text></text></feedback></answer></question>';
}
$xml .= '</quiz>';
$path = make_request_directory() . '/import.xml';
file_put_contents($path, $xml);
$f = new qformat_xml();
$f->setCategory($cat);
$f->setContexts([$context]);
$f->setCourse($course);
$f->setFilename($path);
$f->setRealfilename('import.xml');
$f->setCatfromfile(false);
$f->setContextfromfile(false);
$f->setStoponerror(true);
ob_start();
$f->importpreprocess() && $f->importprocess() && $f->importpostprocess();
ob_end_clean();
foreach (array_values($f->questionids) as $i => $qid) {
    quiz_add_quiz_question($qid, $quiz, $i + 1);
}
$quizobj = \mod_quiz\quiz_settings::create($quiz->id);
$structure = \mod_quiz\structure::create_for_quiz($quizobj);
// a second section from slot 3, shuffled
$structure->add_section_heading(3, 'Part two');
$sections = $DB->get_records('quiz_sections', ['quizid' => $quiz->id], 'firstslot');
$second = array_values($sections)[1];
$structure->set_section_shuffle($second->id, 1);
// a grade item per section
$structure->create_grade_item((object) ['quizid' => $quiz->id, 'name' => 'Part one']);
$structure->create_grade_item((object) ['quizid' => $quiz->id, 'name' => 'Part two']);
$items = array_values($DB->get_records('quiz_grade_items', ['quizid' => $quiz->id], 'sortorder'));
$structure = \mod_quiz\structure::create_for_quiz(\mod_quiz\quiz_settings::create($quiz->id));
foreach ($DB->get_records('quiz_slots', ['quizid' => $quiz->id], 'slot') as $slot) {
    $structure->update_slot_grade_item($slot, $slot->slot <= 2 ? $items[0]->id : $items[1]->id);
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
