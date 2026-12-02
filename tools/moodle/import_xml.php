<?php
// Pass 0: import a Moodle XML file into a fresh course's question bank twice, to see what a
// second import of the same questions (same ID numbers) does.
//   php quizby/import_xml.php /tmp/questions.xml

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');
require_once($CFG->dirroot . '/question/editlib.php');

$file = $argv[1];
\core\session\manager::set_user(get_admin());
$gen = new testing_data_generator();
$course = $gen->create_course(['shortname' => 'quizby-xml-' . time()]);
$branch = (int)$CFG->branch;
if ($branch >= 500) {
    // 5.x: questions live in a question bank activity; a course gets a shared bank on demand.
    $bank = \core_question\local\bank\question_bank_helper::create_default_open_instance($course, 'quizby XML test');
    $context = context_module::instance($bank->id);
} else {
    $context = context_course::instance($course->id);
}
$top = question_get_top_category($context->id, true);
$cat = question_make_default_categories([$context]);

for ($round = 1; $round <= 2; $round++) {
    $qformat = new qformat_xml();
    $qformat->setCategory($cat);
    $qformat->setContexts([$context]);
    $qformat->setCourse($course);
    $qformat->setFilename($file);
    $qformat->setRealfilename(basename($file));
    $qformat->setMatchgrades('error');
    $qformat->setCatfromfile(true);
    $qformat->setContextfromfile(false);
    $qformat->setStoponerror(true);
    ob_start();
    $ok = $qformat->importpreprocess() && $qformat->importprocess() && $qformat->importpostprocess();
    $log = ob_get_clean();
    echo "round {$round}: " . ($ok ? 'ok' : 'FAILED') . ', ' . count($qformat->questionids) . " questions\n";
    if (!$ok) {
        echo strip_tags($log) . "\n";
    }
}
$rows = $DB->get_records_sql('SELECT q.id, q.name, qbe.idnumber, qc.name AS cat
    FROM {question} q JOIN {question_versions} qv ON qv.questionid = q.id
    JOIN {question_bank_entries} qbe ON qbe.id = qv.questionbankentryid
    JOIN {question_categories} qc ON qc.id = qbe.questioncategoryid
    WHERE qc.contextid = ? ORDER BY q.id', [$context->id]);
foreach ($rows as $r) {
    echo "  {$r->id} '{$r->name}' idnumber=" . ($r->idnumber ?? 'NULL') . " in '{$r->cat}'\n";
}
