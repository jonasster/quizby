import type { AuthoredType } from '@quizby/schema';
import type { Strings } from '../i18n';

/**
 * How each question type shows in the editor: its ink (the brand's colour family for the kind of answer),
 * its name and its Alt shortcut. Keys avoid Alt+D, Alt+E and Alt+F, which browsers keep for themselves.
 */
export const TYPE_META: Record<AuthoredType, { ink: 'choose' | 'typein' | 'calc' | 'arrange' | 'write' | 'info'; label: keyof Strings; key: string }> = {
  multichoice: { ink: 'choose', label: 'typeMultichoice', key: 'M' },
  truefalse: { ink: 'choose', label: 'typeTruefalse', key: 'T' },
  shortanswer: { ink: 'typein', label: 'typeShortanswer', key: 'S' },
  numerical: { ink: 'calc', label: 'typeNumerical', key: 'N' },
  calculated: { ink: 'calc', label: 'typeCalculated', key: 'L' },
  calculatedsimple: { ink: 'calc', label: 'typeCalculatedsimple', key: 'J' },
  calculatedmulti: { ink: 'calc', label: 'typeCalculatedmulti', key: 'X' },
  match: { ink: 'arrange', label: 'typeMatch', key: 'P' },
  randomsamatch: { ink: 'arrange', label: 'typeRandomsamatch', key: 'R' },
  gapselect: { ink: 'choose', label: 'typeGapselect', key: 'G' },
  ddwtos: { ink: 'arrange', label: 'typeDdwtos', key: 'K' },
  ordering: { ink: 'arrange', label: 'typeOrdering', key: 'O' },
  multianswer: { ink: 'typein', label: 'typeMultianswer', key: 'C' },
  ddimageortext: { ink: 'arrange', label: 'typeDdimageortext', key: 'B' },
  ddmarker: { ink: 'arrange', label: 'typeDdmarker', key: 'A' },
  essay: { ink: 'write', label: 'typeEssay', key: 'W' },
  description: { ink: 'info', label: 'typeDescription', key: 'I' },
};

export const isAuthored = (qtype: string): qtype is AuthoredType => qtype in TYPE_META;

/** Moodle's accepted weights, from 100 % down, as stored. */
export const pct = (f: number) => `${Math.round(f * 100000) / 1000} %`;
