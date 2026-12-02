<?php
// Pass 7: Moodle's own Moodle XML, the way a teacher downloads a question bank. Moodle imports a varied set of
// questions into a fresh course, then exports their category with its own exporter, so the file has Moodle's
// quirks (formats, empty elements, CDATA, file encodings), not quizby's.
//   php quizby/export_moodle_xml.php /tmp/moodle-export.xml

define('CLI_SCRIPT', true);
require(dirname(__DIR__) . '/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');

$out = $argv[1] ?? '/tmp/moodle-export.xml';
\core\session\manager::set_user(get_admin());
$gen = new testing_data_generator();
$course = $gen->create_course(['fullname' => 'quizby Moodle export', 'shortname' => 'quizby-export-' . time()]);
// Questions in a quiz's own bank: 5.x has no course-level question categories any more, and this works on 4.5 too.
$quiz = $gen->create_module('quiz', ['course' => $course->id, 'name' => 'Holder']);
$context = context_module::instance(get_coursemodule_from_instance('quiz', $quiz->id, $course->id, false, MUST_EXIST)->id);
$cat = $gen->get_plugin_generator('core_question')->create_question_category(['contextid' => $context->id, 'name' => 'Exported by Moodle']);

$cell = base64_encode(file_get_contents(__DIR__ . '/assets/cell.png'));
$bg = base64_encode(file_get_contents(__DIR__ . '/assets/dd-background.png'));
$xml = <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="multichoice">
    <name><text>Image MC</text></name>
    <questiontext format="html"><text><![CDATA[<p>What is the orange part?</p><p><img src="@@PLUGINFILE@@/cell.png" alt="A cell with an orange centre" width="240" height="140"></p>]]></text>
      <file name="cell.png" path="/" encoding="base64">{$cell}</file></questiontext>
    <generalfeedback format="html"><text>The nucleus is in the middle.</text></generalfeedback>
    <defaultgrade>2</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden><idnumber>ME-1</idnumber>
    <single>true</single><shuffleanswers>true</shuffleanswers><answernumbering>ABCD</answernumbering>
    <correctfeedback format="html"><text>Right.</text></correctfeedback>
    <answer fraction="100" format="html"><text>Nucleus</text><feedback format="html"><text>Yes.</text></feedback></answer>
    <answer fraction="0" format="html"><text>Cell wall</text><feedback format="html"><text></text></feedback></answer>
    <hint format="html"><text>Look at the middle.</text></hint>
    <tags><tag><text>cells</text></tag><tag><text>images</text></tag></tags>
  </question>
  <question type="multichoice">
    <name><text>Several right</text></name>
    <questiontext format="moodle_auto_format"><text>Which are organelles?</text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback>
    <defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <single>false</single><shuffleanswers>false</shuffleanswers><answernumbering>abc</answernumbering>
    <answer fraction="50" format="html"><text>Nucleus</text><feedback format="html"><text></text></feedback></answer>
    <answer fraction="50" format="html"><text>Ribosome</text><feedback format="html"><text></text></feedback></answer>
    <answer fraction="-100" format="html"><text>Cell membrane fluid</text><feedback format="html"><text></text></feedback></answer>
  </question>
  <question type="truefalse">
    <name><text>TF</text></name>
    <questiontext format="html"><text>Bacteria have a nucleus.</text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>1</penalty><hidden>0</hidden>
    <answer fraction="0" format="moodle_auto_format"><text>true</text><feedback format="html"><text>No.</text></feedback></answer>
    <answer fraction="100" format="moodle_auto_format"><text>false</text><feedback format="html"><text>Right.</text></feedback></answer>
  </question>
  <question type="shortanswer">
    <name><text>Powerhouse</text></name>
    <questiontext format="html"><text><![CDATA[<p>Which organelle is the powerhouse of the cell?</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <usecase>0</usecase>
    <answer fraction="100" format="moodle_auto_format"><text>mitochondrion</text><feedback format="html"><text></text></feedback></answer>
    <answer fraction="80" format="moodle_auto_format"><text>mitochondria</text><feedback format="html"><text>Plural, but fine.</text></feedback></answer>
  </question>
  <question type="numerical">
    <name><text>Gravity</text></name>
    <questiontext format="html"><text><![CDATA[<p>What is g on Earth?</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <answer fraction="100" format="moodle_auto_format"><text>9.81</text><feedback format="html"><text></text></feedback><tolerance>0.05</tolerance></answer>
    <units><unit><multiplier>1</multiplier><unit_name>m/s²</unit_name></unit><unit><multiplier>100</multiplier><unit_name>cm/s²</unit_name></unit></units>
    <unitgradingtype>1</unitgradingtype><unitpenalty>0.1000000</unitpenalty><showunits>0</showunits><unitsleft>0</unitsleft>
  </question>
  <question type="matching">
    <name><text>Match organelles</text></name>
    <questiontext format="html"><text><![CDATA[<p>Match each organelle to its job.</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <shuffleanswers>true</shuffleanswers><shownumcorrect/>
    <subquestion format="html"><text><![CDATA[<p>Nucleus</p>]]></text><answer><text>Holds the DNA</text></answer></subquestion>
    <subquestion format="html"><text><![CDATA[<p>Ribosome</p>]]></text><answer><text>Makes proteins</text></answer></subquestion>
    <subquestion format="html"><text></text><answer><text>Digests food</text></answer></subquestion>
  </question>
  <question type="essay">
    <name><text>Explain osmosis</text></name>
    <questiontext format="html"><text><![CDATA[<p>Explain osmosis.</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><defaultgrade>3</defaultgrade><penalty>0</penalty><hidden>0</hidden>
    <responseformat>editor</responseformat><responserequired>1</responserequired><responsefieldlines>15</responsefieldlines>
    <minwordlimit>20</minwordlimit><maxwordlimit>300</maxwordlimit><attachments>1</attachments><attachmentsrequired>0</attachmentsrequired><maxbytes>0</maxbytes><filetypeslist></filetypeslist>
    <graderinfo format="html"><text>Water across a membrane.</text></graderinfo>
    <responsetemplate format="html"><text>Osmosis is …</text></responsetemplate>
  </question>
  <question type="description">
    <name><text>Read this</text></name>
    <questiontext format="html"><text><![CDATA[<p>The next questions are about cells.</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><defaultgrade>0</defaultgrade><penalty>0</penalty><hidden>0</hidden>
  </question>
  <question type="ddimageortext">
    <name><text>Label the cell</text></name>
    <questiontext format="html"><text><![CDATA[<p>Drag the labels onto the picture.</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <shuffleanswers/>
    <file name="dd-background.png" path="/" encoding="base64">{$bg}</file>
    <drag><no>1</no><text>Nucleus</text><draggroup>1</draggroup></drag>
    <drag><no>2</no><text>Membrane</text><draggroup>1</draggroup></drag>
    <drop><text>centre</text><no>1</no><choice>1</choice><xleft>175</xleft><ytop>115</ytop></drop>
    <drop><text>edge</text><no>2</no><choice>2</choice><xleft>40</xleft><ytop>115</ytop></drop>
  </question>
  <question type="ddmarker">
    <name><text>Mark the cell</text></name>
    <questiontext format="html"><text><![CDATA[<p>Put the markers on the picture.</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <showmisplaced/>
    <file name="dd-background.png" path="/" encoding="base64">{$bg}</file>
    <drag><no>1</no><text>Nucleus</text><noofdrags>1</noofdrags></drag>
    <drag><no>2</no><text>Edge</text><infinite/><noofdrags>1</noofdrags></drag>
    <drop><no>1</no><shape>circle</shape><coords>200,130;40</coords><choice>1</choice></drop>
    <drop><no>2</no><shape>rectangle</shape><coords>0,0;400,20</coords><choice>2</choice></drop>
    <drop><no>3</no><shape>polygon</shape><coords>0,200;60,260;0,260</coords><choice>2</choice></drop>
  </question>
  <question type="calculated">
    <name><text>Rectangle perimeter</text></name>
    <questiontext format="html"><text><![CDATA[<p>A rectangle is {a} cm by {b} cm. What is its perimeter?</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <synchronize>0</synchronize><single>0</single><answernumbering>abc</answernumbering><shuffleanswers>1</shuffleanswers>
    <answer fraction="100"><text>2*({a}+{b})</text><tolerance>0.01</tolerance><tolerancetype>1</tolerancetype><correctanswerformat>1</correctanswerformat><correctanswerlength>2</correctanswerlength><feedback format="html"><text></text></feedback></answer><answer fraction="50"><text>{a}+{b}</text><tolerance>0.01</tolerance><tolerancetype>1</tolerancetype><correctanswerformat>1</correctanswerformat><correctanswerlength>2</correctanswerlength><feedback format="html"><text></text></feedback></answer>
    <units><unit><multiplier>1</multiplier><unit_name>cm</unit_name></unit></units><unitgradingtype>1</unitgradingtype><unitpenalty>0.1000000</unitpenalty><showunits>0</showunits><unitsleft>0</unitsleft>
    <dataset_definitions><dataset_definition><status><text>private</text></status><name><text>a</text></name><type>calculated</type><distribution><text>uniform</text></distribution><minimum><text>1</text></minimum><maximum><text>10</text></maximum><decimals><text>1</text></decimals><itemcount>3</itemcount><dataset_items><dataset_item><number>1</number><value>2.5</value></dataset_item><dataset_item><number>2</number><value>7.1</value></dataset_item><dataset_item><number>3</number><value>4.0</value></dataset_item></dataset_items><number_of_items>3</number_of_items></dataset_definition><dataset_definition><status><text>private</text></status><name><text>b</text></name><type>calculated</type><distribution><text>uniform</text></distribution><minimum><text>1</text></minimum><maximum><text>10</text></maximum><decimals><text>1</text></decimals><itemcount>3</itemcount><dataset_items><dataset_item><number>1</number><value>3.2</value></dataset_item><dataset_item><number>2</number><value>1.9</value></dataset_item><dataset_item><number>3</number><value>8.8</value></dataset_item></dataset_items><number_of_items>3</number_of_items></dataset_definition></dataset_definitions>
    <hint format="html"><text>Add all four sides.</text></hint>
  </question>
  <question type="calculatedsimple">
    <name><text>Car speed</text></name>
    <questiontext format="html"><text><![CDATA[<p>A car drives {d} km in {t} hours. How fast, in km/h?</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <synchronize>0</synchronize><single>0</single><answernumbering>abc</answernumbering><shuffleanswers>1</shuffleanswers>
    <answer fraction="100"><text>{d}/{t}</text><tolerance>2</tolerance><tolerancetype>2</tolerancetype><correctanswerformat>2</correctanswerformat><correctanswerlength>3</correctanswerlength><feedback format="html"><text></text></feedback></answer>
    <unitgradingtype>0</unitgradingtype><unitpenalty>0.1000000</unitpenalty><showunits>3</showunits><unitsleft>0</unitsleft>
    <dataset_definitions><dataset_definition><status><text>private</text></status><name><text>d</text></name><type>calculated</type><distribution><text>uniform</text></distribution><minimum><text>50</text></minimum><maximum><text>250</text></maximum><decimals><text>0</text></decimals><itemcount>3</itemcount><dataset_items><dataset_item><number>1</number><value>120</value></dataset_item><dataset_item><number>2</number><value>95</value></dataset_item><dataset_item><number>3</number><value>210</value></dataset_item></dataset_items><number_of_items>3</number_of_items></dataset_definition><dataset_definition><status><text>private</text></status><name><text>t</text></name><type>calculated</type><distribution><text>uniform</text></distribution><minimum><text>1</text></minimum><maximum><text>4</text></maximum><decimals><text>1</text></decimals><itemcount>3</itemcount><dataset_items><dataset_item><number>1</number><value>1.5</value></dataset_item><dataset_item><number>2</number><value>2.0</value></dataset_item><dataset_item><number>3</number><value>3.5</value></dataset_item></dataset_items><number_of_items>3</number_of_items></dataset_definition></dataset_definitions>
  </question>
  <question type="calculatedmulti">
    <name><text>Square of x</text></name>
    <questiontext format="html"><text><![CDATA[<p>What is {x} squared?</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><defaultgrade>1</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <synchronize>0</synchronize><single>1</single><answernumbering>abc</answernumbering><shuffleanswers>1</shuffleanswers>
    <correctfeedback format="html"><text>Right.</text></correctfeedback><partiallycorrectfeedback format="html"><text>Partly.</text></partiallycorrectfeedback><incorrectfeedback format="html"><text>No.</text></incorrectfeedback>
    <answer fraction="100"><text>{={x}*{x}}</text><tolerance>0.01</tolerance><tolerancetype>1</tolerancetype><correctanswerformat>1</correctanswerformat><correctanswerlength>2</correctanswerlength><feedback format="html"><text>Yes.</text></feedback></answer><answer fraction="0"><text>{={x}*2}</text><tolerance>0.01</tolerance><tolerancetype>1</tolerancetype><correctanswerformat>1</correctanswerformat><correctanswerlength>2</correctanswerlength><feedback format="html"><text></text></feedback></answer><answer fraction="0"><text>{={x}+{x}+1}</text><tolerance>0.01</tolerance><tolerancetype>1</tolerancetype><correctanswerformat>1</correctanswerformat><correctanswerlength>2</correctanswerlength><feedback format="html"><text></text></feedback></answer>
    <dataset_definitions><dataset_definition><status><text>private</text></status><name><text>x</text></name><type>calculated</type><distribution><text>uniform</text></distribution><minimum><text>2</text></minimum><maximum><text>9</text></maximum><decimals><text>0</text></decimals><itemcount>3</itemcount><dataset_items><dataset_item><number>1</number><value>3</value></dataset_item><dataset_item><number>2</number><value>4</value></dataset_item><dataset_item><number>3</number><value>5</value></dataset_item></dataset_items><number_of_items>3</number_of_items></dataset_definition></dataset_definitions>
  </question>
  <question type="multianswer">
    <name><text>Cloze capital</text></name>
    <questiontext format="html"><text><![CDATA[<p>The capital of Denmark is {1:SHORTANSWER:=Copenhagen}.</p>]]></text></questiontext>
    <generalfeedback format="html"><text></text></generalfeedback><penalty>0.3333333</penalty><hidden>0</hidden>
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

// Now Moodle's own export of that category, as a teacher would download it.
$e = new qformat_xml();
$e->setContexts([$context]);
$e->setCategory($cat);
$e->setCourse($course);
$e->setCattofile(true);
$e->setContexttofile(true);
$e->setFilename('moodle-export');
$e->exportpreprocess();
$content = $e->exportprocess();
file_put_contents($out, $content);
echo "branch {$CFG->branch}: exported " . count($f->questionids) . " questions, " . strlen($content) . " bytes to {$out}\n";
