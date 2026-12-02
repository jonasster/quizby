// A fixture quiz that uses everything the Moodle writer supports so far. The unit tests read it,
// and scripts/moodle-restore-test.ts restores it on real Moodles.

import { parseQuiz, QuestionContent } from '@quizby/schema';
import type { ExportBundle } from './bundle';

const png = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const CELL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAPAAAACMCAIAAADN17N/AAAFU0lEQVR4nO3dvY3cOhRA4VnDXTjfxIDrcOAG2II7cAXuwC1MAw5cxwIM7HwrcOjEgYCBMNJoSfGSvD/npA9vV2/ehwuuRiKf/v39fSHy0rvZF0AkGaDJVYAmVwGaXAVochWgyVWAJlcBmlwFaHLV+9kXYLuPn7/1+LH51/cePzZCT3z1PYVsS3A/CNCq7ZaH8uigTfMtKYdct8QCLY74+vPHpUPpy1fZH5jD4PYPuhFxJ7ITuWfXuH2CPodYod3eyrM73H5An0BsWrC47+wCt3nQVY4dCxb0nS3Ltgq63HFYxO24Lco2BrrQMYhlcRuSbQb0m5RB3Bu3CdbaQeN4fMmybL2gjykzj6fLzipZawQNZVUlU6x1gT6gzEjWLDurYa0FNJStlHSzng/6EWVGslHZeSrrmaCh7KCkjPUc0FB2VlLDegLoXc0sMLyyzmNNDwUN5QilqazHbWOA5iBd954GG/bC24gJDeWYpRmjujvorWaWy8FZ556m+y450EzXzQqk6/Kj14SGMk0Z1V0mNJpp1qiWB41mmmhaeMlxd338/Uclyw/BtYfkhEYzFXY36QTntBhoNJMG0zKg0UxKTAuARjPpMd0KGs2kynTTXQ40t2wGwC2gHvc9zoNGs+wut/hOEqZPgkZzv83JI8tOzaYFQIf9H3BM+eX59fhf//Tnw8E/5VO9DAPNeH5E+U3EtbgDsk5tQ7oaNJq3mk87LpGN6Vxjugl0tM+6K+V1sE6rj7ojaDT3pnzAOvL4yMWmOeu7+sN9eX4doHn7i8Rvp7isAnTY8XynefBvD2v6ujJW/vVhKWj3567q1Bzc9AmBZ5YcccazBs2RTV/rpbGGNqA5sukuoMOunvVo1nYlalfSTOj9biNQm6Hb9TCkdwM0BQMdcL2hdjzHHNLXmlUHE5pcBWhj4znmkC4P0BQJdMAFNJleRjOh7a03llh17AZochWgyVWAJlcBmlwFaHIVoMlVgCZXAZpcBej9b6SO9+nS0O0K+Qa3AvR6PwSegyH9e3QwoclVgDa56mC98ShAUzDQAZfRyod0tPGcaja5Y0KTqwBtbEhHG89dQAdcdazTY1rPlajdVJcJ/bD1CNQgaX0NjGdJ0HGGtB7TMTWnemmloE8fhGg9DaZjaj4nsGJCh11JzzUdVnPiSIphpsewvvtFoTSfjlOwKuIULG+nYHFOYW/WHOh2aTt7k5Nkz8RJsn5Okl1iizDO+ta22BADHfzvFfEbPnyYE0BjWlx2ZMcii41W0Jhu9I1gcc2toDFNqjQLPJx097tDfYNI2jTLPG2HaVKiWezxUUyTBs2Sz0NjmqZrFn7AH9M0V7PAXY5t2zNduD9FB7cNZB+1l38Fa3t93PqgMZp7vVOIaZqiucuSYx3LD7qMojzirW9GNaWBmrtP6IOjP/lL0X1p72vj3m9bjwC9BOs4pRmUR280s/vfww0Qf6V5modO6FuMaq+lqZSngX5kmoW13dKDpyzH7080B/QSrB2U1FCeD3oJ1kZLyihrAX3MmnWIttLjdzg0bICoBfQSrDWXdFPWCPpN1gzs8aXD1+r0UNYLegnW00umKGsHXcKagd2j9Nabzjop2wB9C9m9S5Yd2wNdyHqJJ58KK3z0wARlk6BrZYO75fkZQ47Ngz4hOzLuVLMBkEXHfkCfk+3ed6rfwsq0Y4egG3Fb933uQdzsArF/0O24NStvfIg8u0McC7Qg7mHcxd97yK4RxwXdFbe2chjE6+KCdkY8Jt9tgLanHLsHAVojd8ieDtDkqnHbGBANCNDkKkCTqwBNrgI0uQrQ5CpAk6sATRdP/Qf6qp/gO7WdQwAAAABJRU5ErkJggg==';
const BACKGROUND_PNG = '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';

export function sampleBundle(): ExportBundle {
  const q = (content: unknown) => QuestionContent.parse(content);
  return {
    title: 'Quizby fixture: Cell biology week 3',
    quiz: parseQuiz({
      format: 'quizby-quiz', version: 1,
      settings: {
        intro: '<p>Generated by the Quizby test suite.</p>',
        attempts: 3, gradeMethod: 'highest', behaviour: 'deferredfeedback', timeLimitSeconds: 1800, navigation: 'sequential',
        maxGrade: 20, gradeToPass: 12,
        overallFeedback: [{ fromPercent: 70, text: '<p>Well done.</p>' }, { fromPercent: 0, text: '<p>Read chapter 3 again.</p>' }],
      },
      sections: [
        { id: 's1', heading: 'Organelles', pages: [
          { id: 'p1', slots: [{ id: 'a', kind: 'question', entryId: 'mc1', maxMark: 2 }] },
          { id: 'p2', slots: [{ id: 'b', kind: 'question', entryId: 'mc2' }] },
          { id: 'p3', slots: [{ id: 'c', kind: 'question', entryId: 'dd1' }] },
        ] },
        { id: 's2', heading: 'Revision', pages: [
          { id: 'p4', slots: [{ id: 'd', kind: 'random', categoryId: 'pool' }, { id: 'e', kind: 'random', categoryId: 'pool' }] },
        ] },
      ],
    }),
    categories: [{ id: 'main', name: 'Cell biology', parentId: null }, { id: 'pool', name: 'Revision pool', parentId: null }],
    questions: [
      { entryId: 'mc1', categoryId: 'main', idnumber: 'CB-W3-01', tags: ['week3'], version: 1, content: q({
        qtype: 'multichoice', name: 'Photosynthesis organelle', defaultMark: 2,
        text: '<p>Which organelle carries out photosynthesis in plant cells?</p>',
        generalFeedback: '<p>Photosynthesis happens in the chloroplasts.</p>',
        hints: ['<p>Think about where chlorophyll is.</p>'],
        choices: [
          { id: 'a', text: 'Chloroplast', fraction: 1, feedback: 'Yes.' },
          { id: 'b', text: 'Mitochondrion', fraction: 0, feedback: 'Mitochondria release energy.' },
          { id: 'c', text: 'Ribosome', fraction: 0 },
        ],
        correctFeedback: 'Your answer is correct.', partialFeedback: 'Partly correct.', incorrectFeedback: 'Not correct.',
      }) },
      { entryId: 'mc2', categoryId: 'main', idnumber: 'CB-W3-02', tags: [], version: 1, content: q({
        qtype: 'multichoice', name: 'Orange part',
        text: '<p>What is the orange part?</p><p><img src="@@PLUGINFILE@@/cell.png" alt="A cell with an orange centre" width="240" height="140"></p>',
        textFiles: [{ mediaId: 'img-cell', filename: 'cell.png' }],
        choices: [{ id: 'a', text: 'Nucleus', fraction: 1 }, { id: 'b', text: 'Cell wall', fraction: 0 }],
      }) },
      { entryId: 'dd1', categoryId: 'main', idnumber: 'CB-W3-03', tags: [], version: 1, content: q({
        qtype: 'ddimageortext', name: 'Label the cell', defaultMark: 2, text: '<p>Drag the labels onto the picture.</p>',
        background: { mediaId: 'img-bg', filename: 'dd-background.png' },
        drags: [{ id: 'n', label: 'Nucleus' }, { id: 'm', label: 'Membrane' }],
        drops: [{ id: 'z1', x: 175, y: 115, dragId: 'n', label: 'centre' }, { id: 'z2', x: 40, y: 115, dragId: 'm', label: 'edge' }],
      }) },
      ...['Animal cells have a nucleus.', 'Bacteria have mitochondria.', 'Plant cells have cell walls.'].map((text, i) => ({
        entryId: 'tf' + i, categoryId: 'pool', idnumber: null, tags: [], version: 1,
        content: q({ qtype: 'truefalse', name: 'Pool ' + (i + 1), text: '<p>' + text + '</p>', correct: i !== 1 }),
      })),
    ],
    files: new Map([
      ['img-cell', { data: png(CELL_PNG), mimetype: 'image/png' }],
      ['img-bg', { data: png(BACKGROUND_PNG), mimetype: 'image/png' }],
    ]),
  };
}
