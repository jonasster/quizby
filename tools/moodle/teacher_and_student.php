<?php
// Pass 0: what a real teacher and student would do, done through Moodle's own code paths.
//  1. An editing teacher (default role, no extra rights) restores the .mbz into their existing course,
//     with the same security pre-checks the web restore runs.
//  2. A student takes the restored quiz: starts an attempt, answers every question correctly, submits,
//     and the grade reaches the gradebook.
//   php quizby/teacher_and_student.php /tmp/quizby-quiz.mbz

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/backup/util/includes/restore_includes.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
require_once($CFG->libdir . '/gradelib.php');

$file = $argv[1];
$gen = new testing_data_generator();
\core\session\manager::set_user(get_admin());
$course = $gen->create_course(['fullname' => 'Teacher course', 'shortname' => 'teach-' . time()]);
$teacher = $gen->create_user(['username' => 'teacher' . time()]);
$student = $gen->create_user(['username' => 'student' . time()]);
$gen->enrol_user($teacher->id, $course->id, 'editingteacher');
$gen->enrol_user($student->id, $course->id, 'student');
$coursectx = context_course::instance($course->id);

// ---- 1. the teacher restores into the existing course ----
\core\session\manager::set_user($teacher);
foreach (['moodle/restore:restoreactivity', 'moodle/restore:uploadfile', 'moodle/restore:restorecourse'] as $cap) {
    echo "teacher has {$cap}: " . (has_capability($cap, $coursectx) ? 'yes' : 'no') . "\n";
}
$folder = 'quizby' . time();
$fp = get_file_packer('application/vnd.moodle.backup');
$fp->extract_to_pathname($file, make_backup_temp_directory($folder));
$rc = new restore_controller($folder, $course->id, backup::INTERACTIVE_NO, backup::MODE_GENERAL,
    $teacher->id, backup::TARGET_EXISTING_ADDING);
$ok = $rc->execute_precheck();
$results = $rc->get_precheck_results();
echo 'precheck: ' . ($ok ? 'passed' : 'FAILED') . "\n";
foreach (['errors', 'warnings'] as $kind) {
    foreach ($results[$kind] ?? [] as $msg) {
        echo "  {$kind}: {$msg}\n";
    }
}
if (!$ok) {
    exit(1);
}
$rc->execute_plan();
$rc->destroy();
$quiz = $DB->get_record('quiz', ['course' => $course->id], '*', IGNORE_MULTIPLE);
echo "teacher restore: quiz {$quiz->id} '{$quiz->name}' is in course {$course->id}\n";

// ---- 2. the student takes it ----
\core\session\manager::set_user($student);
$quizobj = \mod_quiz\quiz_settings::create($quiz->id, $student->id);
$attempt = quiz_prepare_and_start_new_attempt($quizobj, 1, null);
$attemptobj = \mod_quiz\quiz_attempt::create($attempt->id);
// Give each question its correct response directly in the attempt's question usage
// (simulated responses would expect answer texts rather than Moodle's internal values).
$now = time();
$quba = question_engine::load_questions_usage_by_activity($attempt->uniqueid);
foreach ($quba->get_slots() as $slot) {
    $q = $quba->get_question($slot);
    echo "  slot {$slot}: {$q->qtype->name()} '{$q->name}'\n";
    $right = $quba->get_correct_response($slot);
    if ($q->qtype->name() === 'essay') {
        // no automatic right answer: the student writes enough words, and a teacher grades it below
        $right = ['answer' => '<p>' . str_repeat('Water moves across a membrane towards the side with more solute. ', 8) . '</p>',
            'answerformat' => FORMAT_HTML];
    }
    if (is_array($right)) {
        $quba->process_action($slot, $right, $now);
    }
}
question_engine::save_questions_usage_by_activity($quba);
$attemptobj = \mod_quiz\quiz_attempt::create($attempt->id);
if (method_exists($attemptobj, 'process_submit')) {
    $attemptobj->process_submit($now, false);       // 4.4+: submit, then grade
    $attemptobj->process_grade_submission($now);
} else {
    $attemptobj->process_finish($now, false);
}
// ---- 3. the teacher grades what Moodle can't (essays) ----
\core\session\manager::set_user($teacher);
$quba = question_engine::load_questions_usage_by_activity($attempt->uniqueid);
$manual = 0;
foreach ($quba->get_slots() as $slot) {
    if ($quba->get_question_state($slot) == question_state::$needsgrading) {
        $quba->manual_grade($slot, 'Good.', $quba->get_question_max_mark($slot), FORMAT_HTML);
        $manual++;
    }
}
if ($manual) {
    question_engine::save_questions_usage_by_activity($quba);
    $DB->set_field('quiz_attempts', 'sumgrades', $quba->get_total_mark(), ['id' => $attempt->id]);
    // the quiz grade and the gradebook follow the attempt (Moodle 4.2+)
    \mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->recompute_final_grade($student->id);
    echo "teacher graded {$manual} question(s) by hand\n";
}
$attemptobj = \mod_quiz\quiz_attempt::create($attempt->id);
$a = $attemptobj->get_attempt();
echo "attempt state {$a->state}, sumgrades {$a->sumgrades} of {$quiz->sumgrades}\n";
$grades = grade_get_grades($course->id, 'mod', 'quiz', $quiz->id, $student->id);
$g = reset($grades->items[0]->grades);
echo "gradebook: {$g->str_grade} of {$grades->items[0]->grademax}, passed: " . ($g->grade >= $grades->items[0]->gradepass ? 'yes' : 'no') . "\n";
