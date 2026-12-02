import type { QuestionContent, QuestionProblem, QuizDoc } from '@quizby/schema';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: unknown) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: {} };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, init);
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? res.statusText, data);
  return data as T;
}

export interface User { id: string; email: string; name: string; role: 'admin' | 'author' }
export interface QuizSummary { id: string; title: string; updatedAt: number; ownerId: string; slots: number; pages: number; maxGrade: number }
export interface Bank { id: string; kind: 'quiz' | 'shared'; name: string; quizId: string | null }
/** A bank in the bank list: for a quiz's own bank, the quiz title; and how many questions it holds. */
export interface BankListing extends Bank { quizTitle: string | null; questions: number }

export interface Category { id: string; bankId: string; parentId: string | null; name: string; sortOrder: number }
/** A question as the editor holds it: the latest content plus the bank fields around it. */
export interface QuestionDraft { categoryId: string; idnumber: string | null; tags: string[]; status: 'ready' | 'draft'; content: QuestionContent }
export interface Use { quizId: string; title: string; version: 'latest' | number }
export interface BankQuestion extends QuestionDraft { id: string; version: number; usedIn: Use[]; updatedAt: number }
export interface Pool { category: { id: string; name: string; bankId: string; bankName: string }; ready: number; drafts: number; usedInQuiz: number; names: string[]; tags: string[] }
export interface Changes {
  at: number; title: { from: string; to: string } | null;
  settings: { key: string; from: unknown; to: unknown }[];
  added: string[]; removed: string[]; edited: string[]; randomChanged: boolean; layoutChanged: boolean;
}
export type ExportCheck = {
  slots: number; pages: number; maxGrade: number; gradeToPass: number; behaviour: string; lastExport: Changes | null;
} & ({ ok: true; marks: number; types: Record<string, number>; problems: { number: number; label: string; entryId: string; name: string; problems: QuestionProblem[] }[] } | { ok: false; error: string });

export interface ImportNote { question: string; qtype: string; message: string }
export interface ImportReport { dryRun: boolean; questions: number; types: Record<string, number>; newCategories: string[]; skipped: ImportNote[]; changed: ImportNote[] }

/** A file as the raw request body (the import route reads it as bytes, with its own size limit). */
async function upload<T>(url: string, file: Blob, headers: Record<string, string> = { 'Content-Type': 'application/xml' }): Promise<T> {
  const res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers, body: file });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? res.statusText, data);
  return data as T;
}

export interface Media { id: string; filename: string; mime: string; size: number }
/** Where the editor and preview load an uploaded image from. */
export const mediaUrl = (id: string) => `/api/media/${encodeURIComponent(id)}`;

export const api = {
  /** An image into the bank of a question's category. */
  uploadImage: (categoryId: string, file: File) =>
    upload<{ media: Media }>(`/api/categories/${categoryId}/media`, file, { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) }),
  me: () => request<{ user: User | null }>('GET', '/api/auth/me'),
  login: (email: string, password: string) => request<{ user: User }>('POST', '/api/auth/login', { email, password }),
  logout: () => request('POST', '/api/auth/logout'),
  changePassword: (current: string, next: string) => request('POST', '/api/auth/password', { current, next }),

  users: () => request<{ users: (User & { createdAt: number })[] }>('GET', '/api/users'),
  createUser: (u: { email: string; name: string; password: string; role: User['role'] }) => request('POST', '/api/users', u),
  resetPassword: (userId: string, password: string) => request('PUT', `/api/users/${userId}/password`, { password }),

  quizzes: () => request<{ quizzes: QuizSummary[] }>('GET', '/api/quizzes'),
  createQuiz: (title: string) => request<{ quiz: { id: string } }>('POST', '/api/quizzes', { title }),
  quiz: (id: string) => request<{ quiz: { id: string; title: string; doc: QuizDoc; revision: number; updatedAt: number }; bank: Bank; questions: (QuestionDraft & { id: string; bankId: string; version: number })[] }>('GET', `/api/quizzes/${id}`),
  saveQuiz: (id: string, revision: number, doc: QuizDoc, title: string) => request<{ revision: number }>('PUT', `/api/quizzes/${id}`, { revision, doc, title }),
  deleteQuiz: (id: string) => request('DELETE', `/api/quizzes/${id}`),
  categories: (bankId: string) => request<{ categories: Category[] }>('GET', `/api/banks/${bankId}/categories`),
  banks: () => request<{ banks: BankListing[] }>('GET', '/api/banks'),
  createBank: (name: string) => request<{ bank: Bank }>('POST', '/api/banks', { name }),
  createCategory: (bankId: string, name: string, parentId: string | null) => request<{ category: Category }>('POST', `/api/banks/${bankId}/categories`, { name, parentId }),
  updateCategory: (id: string, patch: { name?: string; parentId?: string | null }) => request('PATCH', `/api/categories/${id}`, patch),
  deleteCategory: (id: string) => request('DELETE', `/api/categories/${id}`),
  pool: (categoryId: string, sub: boolean, exclude: string[], opts: { tags?: string[]; qtype?: string } = {}) =>
    request<Pool>('GET', `/api/categories/${categoryId}/pool?sub=${sub ? 1 : 0}&exclude=${exclude.join(',')}&tags=${encodeURIComponent((opts.tags ?? []).join(','))}${opts.qtype ? `&qtype=${opts.qtype}` : ''}`),
  bulkQuestions: (change: { ids: string[]; categoryId?: string; addTags?: string[]; removeTags?: string[]; status?: 'ready' | 'draft' }) => request<{ changed: number }>('PATCH', '/api/questions', change),
  deleteQuestion: (id: string) => request('DELETE', `/api/questions/${id}`),
  questionVersions: (id: string) => request<{ versions: { version: number; status: string; createdAt: number; content: QuestionContent }[] }>('GET', `/api/questions/${id}`),
  bankXmlUrl: (bankId: string, categoryId?: string) => `/api/banks/${bankId}/export/xml${categoryId ? `?category=${categoryId}` : ''}`,
  importXml: (bankId: string, file: Blob, opts: { dryRun: boolean; into?: string }) =>
    upload<ImportReport>(`/api/banks/${bankId}/import?dryRun=${opts.dryRun ? 1 : 0}${opts.into ? `&into=${opts.into}` : ''}`, file),
  bankQuestions: (bankId: string) => request<{ questions: BankQuestion[] }>('GET', `/api/banks/${bankId}/questions`),
  createQuestion: (id: string, q: QuestionDraft) => request<{ question: { id: string; version: number } }>('POST', '/api/questions', { id, ...q }),
  saveQuestion: (id: string, q: QuestionDraft) => request<{ question: { id: string; version: number } }>('PUT', `/api/questions/${id}`, q),
  exportCheck: (quizId: string) => request<ExportCheck>('GET', `/api/quizzes/${quizId}/export-check`),
  /** plain links: the browser downloads the file itself */
  exportUrl: (id: string, format: 'mbz' | 'xml') => `/api/quizzes/${id}/export/${format}`,
};
