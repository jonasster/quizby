import { isNull } from 'drizzle-orm';
import { flattenSlots, parseQuiz } from '@quizby/schema';
import { type Db, quizzes } from './db';

export interface Use { quizId: string; title: string; version: 'latest' | number }

/**
 * Which quizzes use which questions (fixed slots) and which categories (random slots). Quizzes keep
 * their structure as JSON, so this reads them; fine at the size of a department's quizzes.
 */
export async function usage(db: Db) {
  const rows = await db.select({ id: quizzes.id, title: quizzes.title, doc: quizzes.doc }).from(quizzes).where(isNull(quizzes.deletedAt));
  const questions = new Map<string, Use[]>();
  const pools = new Map<string, { quizId: string; title: string; draws: number }[]>();
  for (const r of rows) {
    const doc = parseQuiz(JSON.parse(r.doc));
    const draws = new Map<string, number>();
    for (const { slot } of flattenSlots(doc)) {
      if (slot.kind === 'question') {
        const list = questions.get(slot.entryId) ?? [];
        if (!list.some((u) => u.quizId === r.id)) list.push({ quizId: r.id, title: r.title, version: slot.version });
        questions.set(slot.entryId, list);
      } else {
        draws.set(slot.categoryId, (draws.get(slot.categoryId) ?? 0) + 1);
      }
    }
    for (const [cat, n] of draws) pools.set(cat, [...(pools.get(cat) ?? []), { quizId: r.id, title: r.title, draws: n }]);
  }
  return { questions, pools };
}
