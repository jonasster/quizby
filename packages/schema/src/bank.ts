import { z } from 'zod';
import { QuestionContent } from './questions';

/**
 * Question banks, as in Moodle 5: every quiz has its own bank, and there are shared banks that
 * several quizzes use. A bank holds categories; a category holds question entries; an entry has
 * versions. Slots in a quiz point at entries.
 */

export const BankKind = z.enum(['quiz', 'shared']);
export type BankKind = z.infer<typeof BankKind>;

export const QuestionStatus = z.enum(['ready', 'draft']);

export interface Bank { id: string; kind: BankKind; name: string; quizId: string | null; ownerId: string; createdAt: number }
export interface Category { id: string; bankId: string; parentId: string | null; name: string; sortOrder: number }
export interface QuestionEntry {
  id: string; categoryId: string;
  /** Moodle's "ID number": unique within the category when set */
  idnumber: string | null;
  tags: string[];
  createdBy: string; createdAt: number;
}
export interface QuestionVersion {
  id: string; entryId: string; version: number; status: z.infer<typeof QuestionStatus>;
  content: QuestionContent; createdBy: string; createdAt: number;
}

/** What the server accepts when a question is created or a new version saved. */
export const QuestionInput = z.object({
  categoryId: z.string(),
  idnumber: z.string().max(100).nullable().default(null),
  tags: z.array(z.string().min(1).max(50)).default([]),
  status: QuestionStatus.default('ready'),
  content: QuestionContent,
});
export type QuestionInput = z.infer<typeof QuestionInput>;
