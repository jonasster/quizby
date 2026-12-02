import { and, eq, isNull } from 'drizzle-orm';
import { banks, type Db, quizzes } from './db';
import type { SessionUser } from './env';

/**
 * Who may use what, for now: the owner and admins. Sharing quizzes and banks with colleagues
 * comes with review and teamwork (pass 14).
 */

export async function quizFor(db: Db, user: SessionUser, quizId: string) {
  const [q] = await db.select().from(quizzes).where(and(eq(quizzes.id, quizId), isNull(quizzes.deletedAt)));
  if (!q) return null;
  return q.ownerId === user.id || user.role === 'admin' ? q : null;
}

export async function bankFor(db: Db, user: SessionUser, bankId: string) {
  const [b] = await db.select().from(banks).where(eq(banks.id, bankId));
  if (!b) return null;
  if (b.kind === 'quiz' && b.quizId) return (await quizFor(db, user, b.quizId)) ? b : null;
  return b.ownerId === user.id || user.role === 'admin' ? b : null;
}
