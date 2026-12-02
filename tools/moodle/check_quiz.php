<?php
// Pass 0: inspect the quizzes in a course after a restore: settings, slots (fixed and random),
// where the questions live, their files, and grading every fixed question with its correct answer.
//   php quizby/check_quiz.php <courseid>

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');

$courseid = (int)($argv[1] ?? 0);
\core\session\manager::set_user(get_admin());
$fs = get_file_storage();

$quizzes = $DB->get_records('quiz', ['course' => $courseid], 'id');
if (!$quizzes) {
    echo "no quizzes in course {$courseid}\n";
    exit(1);
}
foreach ($quizzes as $quiz) {
    $quizobj = \mod_quiz\quiz_settings::create($quiz->id);
    $context = $quizobj->get_context();
    echo "quiz {$quiz->id} '{$quiz->name}': attempts={$quiz->attempts} grademethod={$quiz->grademethod} "
        . "behaviour={$quiz->preferredbehaviour} grade={$quiz->grade} sumgrades={$quiz->sumgrades}\n";
    $gi = $DB->get_record('grade_items', ['itemtype' => 'mod', 'itemmodule' => 'quiz', 'iteminstance' => $quiz->id, 'itemnumber' => 0]);
    echo "  timelimit={$quiz->timelimit} navmethod={$quiz->navmethod} gradepass=" . ($gi ? $gi->gradepass : 'none') . "\n";
    // pass 6: every other setting quizby writes
    echo "  timing: open={$quiz->timeopen} close={$quiz->timeclose} overdue={$quiz->overduehandling} grace={$quiz->graceperiod}"
        . (property_exists($quiz, 'duedate') ? " due={$quiz->duedate}" : ' due=unsupported') . "\n";
    echo "  behaviour: shuffleanswers={$quiz->shuffleanswers} canredo={$quiz->canredoquestions} buildonlast={$quiz->attemptonlast}"
        . " password=" . ($quiz->password === '' ? 'none' : $quiz->password) . " delay1={$quiz->delay1} delay2={$quiz->delay2}\n";
    echo "  review: attempt={$quiz->reviewattempt} correctness={$quiz->reviewcorrectness} maxmarks={$quiz->reviewmaxmarks} marks={$quiz->reviewmarks}"
        . " specific={$quiz->reviewspecificfeedback} general={$quiz->reviewgeneralfeedback} right={$quiz->reviewrightanswer} overall={$quiz->reviewoverallfeedback}\n";
    $cm = get_coursemodule_from_instance('quiz', $quiz->id);
    echo "  completion: tracking={$cm->completion} grade=" . ($cm->completiongradeitemnumber ?? 'none') . " pass={$cm->completionpassgrade}"
        . " exhausted={$quiz->completionattemptsexhausted} minattempts={$quiz->completionminattempts}\n";
    $items = $DB->get_records('quiz_grade_items', ['quizid' => $quiz->id], 'sortorder');
    foreach ($items as $item) {
        $slots = $DB->get_fieldset_select('quiz_slots', 'slot', 'quizgradeitemid = ?', [$item->id]);
        sort($slots);
        echo "  grade item '{$item->name}': slots " . implode(',', $slots) . "\n";
    }
    foreach ($DB->get_records('quiz_sections', ['quizid' => $quiz->id], 'firstslot') as $s) {
        echo "  section from slot {$s->firstslot}: '{$s->heading}'" . ($s->shufflequestions ? ' shuffled' : '') . "\n";
    }
    foreach ($DB->get_records('quiz_feedback', ['quizid' => $quiz->id], 'mingrade DESC') as $f) {
        echo "  overall feedback {$f->mingrade}-{$f->maxgrade}: " . strip_tags($f->feedbacktext) . "\n";
    }
    foreach ($DB->get_records('quiz_slots', ['quizid' => $quiz->id], 'slot') as $slot) {
        $line = "  slot {$slot->slot} page {$slot->page} maxmark " . (float)$slot->maxmark;
        $set = $DB->get_record('question_set_references',
            ['component' => 'mod_quiz', 'questionarea' => 'slot', 'itemid' => $slot->id]);
        if ($set) {
            $filter = json_decode($set->filtercondition, true);
            $catid = $filter['filter']['category']['values'][0] ?? 0;
            $cat = $DB->get_record('question_categories', ['id' => $catid]);
            $n = $cat ? $DB->count_records('question_bank_entries', ['questioncategoryid' => $cat->id]) : 0;
            $line .= $cat
                ? " RANDOM from '{$cat->name}' ({$n} questions, context level " . context::instance_by_id($cat->contextid)->contextlevel . ")"
                : " RANDOM from missing category {$catid}";
            // a tag filter: the restored tag ids must name the tags quizby wrote
            $tagids = $filter['filter']['qtagids']['values'] ?? [];
            if ($tagids) {
                $names = array_map(fn($id) => ($t = core_tag_tag::get((int)$id)) ? $t->name : "missing tag {$id}", $tagids);
                $line .= ' tagged ' . implode(', ', $names);
            }
        }
        echo $line . "\n";
    }
    $quizobj->preload_questions();
    $quizobj->load_questions();
    $quba = question_engine::make_questions_usage_by_activity('mod_quiz', $context);
    $quba->set_preferred_behaviour('deferredfeedback');
    $slotmap = [];
    foreach ($quizobj->get_questions() as $q) {
        if ($q->qtype === 'random' || empty($q->qtype) || empty($q->id)) {
            continue;
        }
        $cat = $DB->get_record('question_categories', ['id' => $q->category]);
        $ctx = context::instance_by_id($cat->contextid);
        $idnumber = $DB->get_field_sql('SELECT qbe.idnumber FROM {question_bank_entries} qbe
            JOIN {question_versions} qv ON qv.questionbankentryid = qbe.id WHERE qv.questionid = ?', [$q->id]);
        $files = [];
        foreach ([['question', 'questiontext'], ['qtype_ddimageortext', 'bgimage'], ['qtype_ddmarker', 'bgimage']] as [$component, $area]) {
            foreach ($fs->get_area_files($ctx->id, $component, $area, $q->id, 'filename', false) as $file) {
                $files[] = "{$area}/{$file->get_filename()} ({$file->get_filesize()} bytes)";
            }
        }
        $tags = array_values(core_tag_tag::get_item_tags_array('core_question', 'question', $q->id));
        $hints = $DB->count_records('question_hints', ['questionid' => $q->id]);
        // the calculated types: each wildcard with its number of values ("shared" when it belongs to the category)
        $wild = $DB->get_records_sql('SELECT qdd.id, qdd.name, qdd.itemcount, qdd.category FROM {question_dataset_definitions} qdd
            JOIN {question_datasets} qd ON qd.datasetdefinition = qdd.id WHERE qd.question = ? ORDER BY qdd.name', [$q->id]);
        $wildtext = $wild ? ' wildcards: ' . implode(', ', array_map(fn($w) => "{$w->name}x{$w->itemcount}" . ($w->category ? ' shared' : ''), $wild)) : '';
        echo "  question {$q->id} {$q->qtype} '{$q->name}' idnumber={$idnumber} category '{$cat->name}' "
            . "context level {$ctx->contextlevel} hints {$hints}" . ($tags ? ' tags: ' . implode(', ', $tags) : '')
            . ($files ? ' files: ' . implode(', ', $files) : '') . $wildtext . "\n";
        $slotmap[] = $quba->add_question(question_bank::load_question($q->id), $q->maxmark ?? $q->defaultmark);
    }
    $quba->start_all_questions();
    // Questions Moodle marks itself get their right answer; essays (no automatic answer) are left to a teacher.
    $auto = [];
    $teacher = 0;
    foreach ($slotmap as $s) {
        $right = $quba->get_correct_response($s);
        if (is_array($right)) {
            $quba->process_action($s, $right);
            $auto[] = $s;
        } else {
            $teacher++;
        }
    }
    $quba->finish_all_questions();
    $max = array_sum(array_map(fn($s) => $quba->get_question_max_mark($s), $auto));
    $total = array_sum(array_map(fn($s) => (float)$quba->get_question_mark($s), $auto));
    echo "  fixed questions, all correct: {$total} of {$max}" . ($teacher ? ", {$teacher} for the teacher to grade" : '') . "\n";
}
