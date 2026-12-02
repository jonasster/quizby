import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, type QuizSummary } from '../api';
import { useI18n } from '../i18n';

const when = (ms: number, lang: string) =>
  new Intl.DateTimeFormat(lang === 'da' ? 'da-DK' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(ms);

/** A row of answer bubbles, one per question (up to eight), with one marked: the quiz at a glance. */
function Bubbles({ n }: { n: number }) {
  const shown = Math.min(Math.max(n, 1), 8);
  return (
    <span className="bubbles" aria-hidden="true">
      {Array.from({ length: shown }, (_, i) => <span key={i} className={n > 0 && i === Math.min(3, shown - 1) ? 'on' : ''} />)}
    </span>
  );
}

export function Quizzes() {
  const { t, f, lang } = useI18n();
  const navigate = useNavigate();
  const [quizzes, setQuizzes] = useState<QuizSummary[] | null>(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.quizzes().then((r) => setQuizzes(r.quizzes)).catch((e) => setError((e as Error).message));
  }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      const r = await api.createQuiz(title.trim());
      navigate(`/quizzes/${r.quiz.id}`);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <main className="page">
      <div className="page-head">
        <h1>{t.quizzes}</h1>
      </div>
      <form className="new-quiz" onSubmit={create}>
        <div className="field">
          <label htmlFor="new-title">{t.quizTitle}</label>
          <input id="new-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Cell biology · Week 3 self-test" />
        </div>
        <button type="submit" className="btn btn-primary" disabled={!title.trim()}>{t.newQuiz}</button>
      </form>
      {error && <p className="error" role="alert">{f(t.error, { message: error })}</p>}
      {quizzes && !quizzes.length && <p className="empty">{t.noQuizzes}</p>}
      {quizzes && quizzes.length > 0 && (
        <ul className="quiz-grid" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {quizzes.map((q) => (
            <li key={q.id}>
              <Link to={`/quizzes/${q.id}`} className="quiz-card">
                <Bubbles n={q.slots} />
                <h2>{q.title}</h2>
                <span className="label">{f(t.quizCount, { slots: q.slots, pages: q.pages, grade: q.maxGrade })}</span>
                <span className="help">{f(t.updated, { when: when(q.updatedAt, lang) })}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
