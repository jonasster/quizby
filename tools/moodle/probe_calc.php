<?php
// Pass 11: how Moodle's calculated code works out and prints numbers, to check Quizby's evaluator against
// (scripts/calc-probe.ts). Reads JSON lines on stdin, prints one JSON line per case:
//   {"kind":"eval","formula":"2*({a}+{b})","values":{"a":"2.5"}}       -> PHP's value, its string and type
//   {"kind":"format","x":"1.005","length":2,"format":1}                 -> format_float (1 decimals, 2 significant)
//   {"kind":"text","text":"{a} is {={a}*2}","values":{...},"length":2,"format":1}  -> replace_expressions_in_text
//   {"kind":"check","formula":"sin()"}                                  -> qtype_calculated_find_formula_errors
//   {"kind":"round","x":"1.955","places":2}                             -> PHP's round()
//   php quizby/probe_calc.php < cases.jsonl
define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->dirroot . '/question/type/calculated/question.php');
error_reporting(E_ALL & ~E_DEPRECATED);
foreach (file('php://stdin', FILE_IGNORE_NEW_LINES) as $line) {
    if (trim($line) === '') { continue; }
    $c = json_decode($line, true);
    $out = [];
    try {
        $vs = new qtype_calculated_variable_substituter($c['values'] ?? ['a' => '1'], '.');
        switch ($c['kind']) {
            case 'eval':
                $v = $vs->calculate($c['formula']);
                $out = ['type' => is_float($v) ? 'float' : (is_int($v) ? 'int' : gettype($v)), 'str' => (string)$v];
                break;
            case 'format':
                $out = ['str' => (string)$vs->format_float((float)$c['x'], $c['length'], (string)$c['format'])];
                break;
            case 'text':
                $out = ['str' => $vs->replace_expressions_in_text($c['text'], $c['length'] ?? null, isset($c['format']) ? (string)$c['format'] : null)];
                break;
            case 'check':
                $out = ['str' => qtype_calculated_find_formula_errors($c['formula']) === false ? 'ok' : 'error'];
                break;
            case 'round':
                $out = ['str' => (string)round((float)$c['x'], $c['places'])];
                break;
        }
    } catch (Throwable $e) {
        $out = ['error' => true];
    }
    echo json_encode($out) . "\n";
}
