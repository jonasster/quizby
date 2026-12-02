import { z } from 'zod';
import { newId } from './ids';

/**
 * A quiz: its settings and its structure. Questions are not stored here: slots point at question
 * entries in a bank, as in Moodle, so one question can be used by several quizzes.
 */

export const QUIZ_FORMAT_VERSION = 1;

const Html = z.string();

/** A slot is one numbered place in the quiz: a fixed question, or a question drawn at random. */
export const FixedSlot = z.object({
  id: z.string(),
  kind: z.literal('question'),
  entryId: z.string(),
  /** 'latest' follows edits to the question; a number keeps that exact version (Moodle's "Always latest" or "v2"). */
  version: z.union([z.literal('latest'), z.number().int().min(1)]).default('latest'),
  /** null = the question's default mark */
  maxMark: z.number().min(0).nullable().default(null),
  /** the student must answer the previous question first (Moodle's padlock) */
  requirePrevious: z.boolean().default(false),
});

export const RandomSlot = z.object({
  id: z.string(),
  kind: z.literal('random'),
  categoryId: z.string(),
  includeSubcategories: z.boolean().default(false),
  /** only questions with all of these tags */
  tags: z.array(z.string()).default([]),
  maxMark: z.number().min(0).default(1),
});

export const Slot = z.discriminatedUnion('kind', [FixedSlot, RandomSlot]);
export type Slot = z.infer<typeof Slot>;

/** A page holds one or more slots; a section is a run of pages under one heading. */
export const Page = z.object({ id: z.string(), slots: z.array(Slot) });
export const Section = z.object({
  id: z.string(),
  heading: z.string().default(''),
  shuffle: z.boolean().default(false),
  pages: z.array(Page).min(1),
});
export type Section = z.infer<typeof Section>;

/** When each thing is shown in the review, as Moodle's review options grid. */
const ReviewMoments = z.object({ during: z.boolean(), immediately: z.boolean(), later: z.boolean(), afterClose: z.boolean() });
const review = (during: boolean, immediately: boolean, later: boolean, afterClose: boolean) => ({ during, immediately, later, afterClose });

export const QuizSettings = z.object({
  intro: Html.default(''),
  // Timing
  openAt: z.number().int().nullable().default(null),
  closeAt: z.number().int().nullable().default(null),
  /** Moodle 5.3+: when the quiz is due (attempts are still allowed after it). Older Moodles leave it out. */
  dueAt: z.number().int().nullable().default(null),
  timeLimitSeconds: z.number().int().min(0).default(0),
  whenTimeExpires: z.enum(['autosubmit', 'graceperiod', 'autoabandon']).default('autosubmit'),
  /** with 'graceperiod': how long students have to submit after time runs out */
  gracePeriodSeconds: z.number().int().min(0).default(0),
  // Grade
  attempts: z.number().int().min(0).default(0), // 0 = unlimited
  gradeMethod: z.enum(['highest', 'average', 'first', 'last']).default('highest'),
  maxGrade: z.number().min(0).default(10),
  gradeToPass: z.number().min(0).default(0),
  /** Moodle 4.4+: each section is its own grade item (named by its heading) as well as the quiz total */
  gradeItemPerSection: z.boolean().default(false),
  /**
   * Activity completion, as Moodle's quiz offers it. Works when the course has completion tracking on.
   * passGrade needs receiveGrade; attemptsExhausted ("or all attempts used") needs passGrade.
   */
  completion: z.object({
    mode: z.enum(['none', 'manual', 'auto']).default('none'),
    receiveGrade: z.boolean().default(false),
    passGrade: z.boolean().default(false),
    attemptsExhausted: z.boolean().default(false),
    minAttempts: z.number().int().min(0).default(0),
  }).default({}),
  // Layout
  navigation: z.enum(['free', 'sequential']).default('free'),
  // Question behaviour
  behaviour: z.enum(['deferredfeedback', 'adaptive', 'adaptivenopenalty', 'deferredcbm', 'immediatefeedback', 'immediatecbm', 'interactive']).default('deferredfeedback'),
  shuffleAnswers: z.boolean().default(true),
  canRedoQuestions: z.boolean().default(false),
  eachAttemptBuildsOnLast: z.boolean().default(false),
  // Review options
  review: z.object({
    attempt: ReviewMoments, correctness: ReviewMoments, maxMarks: ReviewMoments, marks: ReviewMoments,
    specificFeedback: ReviewMoments, generalFeedback: ReviewMoments, rightAnswer: ReviewMoments, overallFeedback: ReviewMoments,
  }).default({
    attempt: review(true, true, true, true), correctness: review(false, true, true, true), maxMarks: review(true, true, true, true),
    marks: review(false, true, true, true), specificFeedback: review(false, true, true, true), generalFeedback: review(false, true, true, true),
    rightAnswer: review(false, true, true, true), overallFeedback: review(false, true, true, true),
  }),
  // Overall feedback: bands from the highest down; each applies from its percentage up to the band above.
  overallFeedback: z.array(z.object({ fromPercent: z.number().min(0).max(100), text: Html })).default([]),
  // Extra restrictions
  password: z.string().default(''),
  delay1Seconds: z.number().int().min(0).default(0),
  delay2Seconds: z.number().int().min(0).default(0),
});
export type QuizSettings = z.infer<typeof QuizSettings>;

export const QuizDoc = z.object({
  // quizzes saved under the earlier names say 'quiddle-quiz' or 'benbur-quiz'; they read as Quizby quizzes
  format: z.enum(['quizby-quiz', 'quiddle-quiz', 'benbur-quiz']).transform(() => 'quizby-quiz' as const),
  version: z.literal(QUIZ_FORMAT_VERSION),
  settings: QuizSettings,
  sections: z.array(Section).min(1),
});
export type QuizDoc = z.infer<typeof QuizDoc>;

export function newQuiz(): QuizDoc {
  return QuizDoc.parse({
    format: 'quizby-quiz', version: QUIZ_FORMAT_VERSION, settings: {},
    sections: [{ id: newId(), pages: [{ id: newId(), slots: [] }] }],
  });
}

/** Slots in quiz order with their 1-based slot number and page number, the way Moodle numbers them. */
export function flattenSlots(doc: QuizDoc): { slot: Slot; number: number; page: number; section: Section; firstInSection: boolean }[] {
  const out: ReturnType<typeof flattenSlots> = [];
  let page = 0;
  for (const section of doc.sections) {
    let first = true;
    for (const p of section.pages) {
      page++;
      for (const slot of p.slots) {
        out.push({ slot, number: out.length + 1, page, section, firstInSection: first });
        first = false;
      }
    }
  }
  return out;
}

export class QuizValidationError extends Error {
  constructor(public issues: z.ZodIssue[]) {
    super('Quiz document is invalid');
  }
}

export function parseQuiz(input: unknown): QuizDoc {
  const r = QuizDoc.safeParse(input);
  if (!r.success) throw new QuizValidationError(r.error.issues);
  return r.data;
}
