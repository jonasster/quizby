import type { QuizSettings } from './quiz';

/**
 * Starting points for a quiz's settings. A preset sets how attempts, feedback and review work; it leaves
 * the title, dates, grade and anything else alone. Picking one is a single undo step in the editor.
 */
export type PresetId = 'practice' | 'selftest' | 'exam';

type Moments = QuizSettings['review']['attempt'];
const m = (during: boolean, immediately: boolean, later: boolean, afterClose: boolean): Moments => ({ during, immediately, later, afterClose });
const all = m(true, true, true, true);
const afterAnswering = m(false, true, true, true);
const onlyAfterClose = m(false, false, false, true);

export const PRESETS: Record<PresetId, Partial<QuizSettings>> = {
  /** Learn by doing: try again at once, see everything. */
  practice: {
    attempts: 0, gradeMethod: 'highest', behaviour: 'interactive', canRedoQuestions: true, eachAttemptBuildsOnLast: false,
    timeLimitSeconds: 0, navigation: 'free',
    review: { attempt: all, correctness: all, maxMarks: all, marks: all, specificFeedback: all, generalFeedback: all, rightAnswer: all, overallFeedback: afterAnswering },
  },
  /** Check yourself: feedback per question, the right answers once you've answered. */
  selftest: {
    attempts: 0, gradeMethod: 'highest', behaviour: 'immediatefeedback', canRedoQuestions: false, eachAttemptBuildsOnLast: false,
    timeLimitSeconds: 0, navigation: 'free',
    review: { attempt: all, correctness: all, maxMarks: all, marks: all, specificFeedback: all, generalFeedback: all, rightAnswer: afterAnswering, overallFeedback: afterAnswering },
  },
  /** One timed attempt; marks and answers only once the quiz has closed. */
  exam: {
    attempts: 1, gradeMethod: 'highest', behaviour: 'deferredfeedback', canRedoQuestions: false, eachAttemptBuildsOnLast: false,
    timeLimitSeconds: 3600, whenTimeExpires: 'autosubmit', navigation: 'free',
    review: {
      attempt: m(true, false, false, true), correctness: onlyAfterClose, maxMarks: all, marks: onlyAfterClose,
      specificFeedback: onlyAfterClose, generalFeedback: onlyAfterClose, rightAnswer: onlyAfterClose, overallFeedback: onlyAfterClose,
    },
  },
};

/** Apply a preset. The exam keeps a time limit the teacher already set. */
export function applyPreset(settings: QuizSettings, id: PresetId): QuizSettings {
  const p = PRESETS[id];
  return { ...settings, ...p, timeLimitSeconds: id === 'exam' && settings.timeLimitSeconds ? settings.timeLimitSeconds : p.timeLimitSeconds ?? settings.timeLimitSeconds };
}

/** Which preset the settings match, if any (the exam matches any time limit). */
export function matchPreset(settings: QuizSettings): PresetId | null {
  for (const id of Object.keys(PRESETS) as PresetId[]) {
    const p = PRESETS[id];
    const same = (Object.keys(p) as (keyof QuizSettings)[]).every((k) => {
      if (id === 'exam' && k === 'timeLimitSeconds') return settings.timeLimitSeconds > 0;
      return JSON.stringify(settings[k]) === JSON.stringify(p[k]);
    });
    if (same) return id;
  }
  return null;
}
