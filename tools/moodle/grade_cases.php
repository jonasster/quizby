<?php
// Pass 8: Moodle grades prescribed answers, so quizby's preview can be checked against it.
//   php quizby/grade_cases.php <courseid> <cases.json>
// cases.json: [{ "id": "...", "question": "<question name>", "behaviour": "deferredfeedback|immediatefeedback|interactive",
//               "tries": [ <answer>, ... ] }]
// An answer names things by their text, so it doesn't depend on Moodle's shuffling:
//   multiple choice {"choose": ["Chloroplast"]}, true/false {"value": true}, short answer and numerical {"text": "...", "unit": "..."},
//   matching {"pairs": {"<item text>": "<answer text>"}}.
// Prints "case <id>: <fraction> <state>": Moodle's fraction and state for the question after the last try.

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');

[$courseid, $file] = [(int)($argv[1] ?? 0), $argv[2] ?? ''];
\core\session\manager::set_user(get_admin());
$cases = json_decode(file_get_contents($file), true);

// questions of the course's quizzes, by name
$byname = [];
foreach ($DB->get_records('quiz', ['course' => $courseid]) as $quiz) {
    $quizobj = \mod_quiz\quiz_settings::create($quiz->id);
    $quizobj->preload_questions();
    $quizobj->load_questions();
    foreach ($quizobj->get_questions() as $q) {
        if (!empty($q->id) && !empty($q->qtype) && $q->qtype !== 'random') {
            $byname[$q->name] = $q->id;
        }
    }
    $context = $quizobj->get_context();
}

$plain = fn($html) => trim(html_entity_decode(strip_tags($html), ENT_QUOTES, 'UTF-8'));

/** Moodle's response data for an answer given by text, for this attempt's shuffled order. */
function moodle_response(question_attempt $qa, array $a, callable $plain): array {
    $q = $qa->get_question();
    $type = $q->get_type_name();
    if ($type === 'multichoice' || $type === 'calculatedmulti') {
        $order = $q->get_order($qa);
        $r = [];
        foreach ($order as $key => $ansid) {
            $chosen = in_array($plain($q->answers[$ansid]->answer), $a['choose'] ?? [], true);
            if ($q instanceof qtype_multichoice_single_question) {
                if ($chosen) { $r['answer'] = $key; }
            } else {
                $r['choice' . $key] = $chosen ? 1 : 0;
            }
        }
        return $r;
    }
    if ($type === 'truefalse') {
        return array_key_exists('value', $a) && $a['value'] !== null ? ['answer' => $a['value'] ? 1 : 0] : [];
    }
    if ($type === 'shortanswer') {
        return ['answer' => $a['text'] ?? ''];
    }
    if ($type === 'numerical' || $type === 'calculated' || $type === 'calculatedsimple') {
        $r = ['answer' => $a['text'] ?? ''];
        if (array_key_exists('unit', $a)) { $r['unit'] = $a['unit']; }
        return $r;
    }
    if ($type === 'match') {
        $r = [];
        $choicekey = [];
        foreach ($q->get_choice_order() as $key => $choiceid) { $choicekey[$plain($q->choices[$choiceid])] = $key; }
        foreach ($q->get_stem_order() as $key => $stemid) {
            $want = $a['pairs'][$plain($q->stems[$stemid])] ?? '';
            $r['sub' . $key] = $choicekey[$want] ?? 0;
        }
        return $r;
    }
    if ($type === 'gapselect' || $type === 'ddwtos' || $type === 'ddimageortext') {
        // each place offers its group's choices in this attempt's shuffled order; find the one with the text
        // (drag onto an image keeps a drop zone object per place, with its group)
        $r = [];
        $i = 0;
        $wanted = $type === 'ddimageortext' ? ($a['drops'] ?? []) : ($a['gaps'] ?? []);
        foreach ($q->places as $place => $group) {
            if (is_object($group)) { $group = $group->group; }
            $want = $wanted[$i++] ?? '';
            $r[$q->field($place)] = '';
            foreach ($q->get_ordered_choices($group) as $key => $choice) {
                if ($want !== '' && $plain($choice->text) === $want) { $r[$q->field($place)] = $key; }
            }
        }
        return $r;
    }
    if ($type === 'ddmarker') {
        // c<key>: "x,y;x,y" for each marker, keyed by its place in this attempt's (maybe shuffled) order
        $r = [];
        foreach ($q->get_ordered_choices(1) as $key => $choice) {
            $label = $plain($choice->text);
            $points = $a['markers'][$label] ?? [];
            $r['c' . $key] = implode(';', array_map(fn($p) => $p[0] . ',' . $p[1], $points));
        }
        return $r;
    }
    if ($type === 'ordering') {
        $keys = [];
        foreach ($a['order'] as $text) {
            foreach ($q->answers as $answer) {
                if ($plain($answer->answer) === $text) { $keys[] = $answer->md5key; }
            }
        }
        return [$q->get_response_fieldname() => implode(',', $keys)];
    }
    if ($type === 'multianswer') {
        // each part is a question of its own type, its fields prefixed sub<i>_
        $r = [];
        $n = 0;
        foreach ($q->subquestions as $i => $subq) {
            $part = $a['parts'][$n++] ?? null;
            if ($part === null) { continue; }
            $prefix = 'sub' . $i . '_';
            $subtype = $subq->get_type_name();
            if ($subtype === 'shortanswer' || $subtype === 'numerical') {
                $r[$prefix . 'answer'] = $part['text'] ?? '';
            } else {
                $substep = new question_attempt_step_subquestion_adapter($qa->get_step(0), $prefix);
                $order = explode(',', $substep->get_qt_var('_order'));
                foreach ($order as $key => $ansid) {
                    $chosen = in_array($plain($subq->answers[$ansid]->answer), $part['choose'] ?? [], true);
                    if ($subq instanceof qtype_multichoice_single_question) {
                        if ($chosen) { $r[$prefix . 'answer'] = $key; }
                    } else {
                        $r[$prefix . 'choice' . $key] = $chosen ? 1 : 0;
                    }
                }
            }
        }
        return $r;
    }
    throw new coding_exception("no answer format for {$type}");
}

foreach ($cases as $case) {
    if (!isset($byname[$case['question']])) {
        echo "case {$case['id']}: missing question '{$case['question']}'\n";
        continue;
    }
    $quba = question_engine::make_questions_usage_by_activity('mod_quiz', $context);
    $quba->set_preferred_behaviour($case['behaviour']);
    $slot = $quba->add_question(question_bank::load_question($byname[$case['question']]), 1);
    // the calculated types: the case says which variant (set of wildcard values) the student gets
    if (isset($case['variant'])) {
        $quba->start_question($slot, $case['variant']);
    } else {
        $quba->start_all_questions();
    }
    $n = count($case['tries']);
    foreach ($case['tries'] as $i => $answer) {
        $qa = $quba->get_question_attempt($slot);
        $response = moodle_response($qa, $answer, $plain);
        if ($case['behaviour'] === 'deferredfeedback') {
            $quba->process_action($slot, $response);
        } else {
            $quba->process_action($slot, $response + ['-submit' => 1]);
            if ($case['behaviour'] === 'interactive' && $i < $n - 1 && !$quba->get_question_state($slot)->is_finished()) {
                $quba->process_action($slot, ['-tryagain' => 1]);
            }
        }
    }
    $quba->finish_all_questions();
    $fraction = $quba->get_question_fraction($slot);
    echo "case {$case['id']}: " . (is_null($fraction) ? 'null' : sprintf('%.7f', $fraction)) . ' ' . $quba->get_question_state($slot) . "\n";
}
