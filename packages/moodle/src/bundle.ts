import type { QuestionContent, QuizDoc } from '@quizby/schema';

/**
 * Everything an export needs, gathered by the server: the quiz, the questions its slots use
 * (and every question in the categories random slots draw from), those questions' categories,
 * and the bytes of every file the questions reference.
 */
export interface ExportCategory { id: string; name: string; parentId: string | null }
export interface ExportQuestion {
  entryId: string;
  categoryId: string;
  idnumber: string | null;
  tags: string[];
  version: number;
  content: QuestionContent;
}
export interface ExportFile { data: Uint8Array; mimetype: string }
export interface ExportBundle {
  title: string;
  quiz: QuizDoc;
  categories: ExportCategory[];
  questions: ExportQuestion[];
  /** by media id */
  files: Map<string, ExportFile>;
}

/** A problem that stops an export, named so the author can fix it. Nothing is dropped silently. */
export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportError';
  }
}
