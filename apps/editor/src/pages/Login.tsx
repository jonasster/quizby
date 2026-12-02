import { useState, type FormEvent } from 'react';
import { api, type User } from '../api';
import { useI18n } from '../i18n';

export function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const { t, lang, setLang } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onLogin((await api.login(email, password)).user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <form onSubmit={submit} aria-labelledby="login-title">
        <img src="/quizby-logo.svg" alt="Quizby" />
        <h1 id="login-title" style={{ fontSize: 26 }}>{t.signIn}</h1>
        <div className="field">
          <label htmlFor="email">{t.email}</label>
          <input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="password">{t.password}</label>
          <input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t.signingIn : t.signIn}</button>
          <button type="button" className="btn btn-quiet btn-small" onClick={() => setLang(lang === 'da' ? 'en' : 'da')}>{t.language}</button>
        </div>
      </form>
    </main>
  );
}
