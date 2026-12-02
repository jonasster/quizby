import { useEffect, useState, type FormEvent } from 'react';
import { api, type User } from '../api';
import { useI18n } from '../i18n';

export function Users() {
  const { t, f } = useI18n();
  const [users, setUsers] = useState<(User & { createdAt: number })[]>([]);
  const [form, setForm] = useState({ email: '', name: '', password: '', role: 'author' as User['role'] });
  const [error, setError] = useState<string | null>(null);
  const load = () => api.users().then((r) => setUsers(r.users)).catch((e) => setError((e as Error).message));
  useEffect(() => void load(), []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.createUser(form);
      setForm({ email: '', name: '', password: '', role: 'author' });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const reset = async (u: User) => {
    const pw = prompt(`${t.resetPassword}: ${u.name}`);
    if (!pw) return;
    try {
      await api.resetPassword(u.id, pw);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <main className="page">
      <div className="page-head"><h1>{t.users}</h1></div>
      <table className="users">
        <thead><tr><th>{t.name}</th><th>{t.email}</th><th>{t.role}</th><th /></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>{u.name}</td><td>{u.email}</td><td>{u.role === 'admin' ? t.admin : t.author}</td>
              <td><button type="button" className="btn btn-small" onClick={() => reset(u)}>{t.resetPassword}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="panel stack" onSubmit={create} aria-labelledby="new-user">
        <h2 id="new-user">{t.newUser}</h2>
        <div className="row">
          <div className="field"><label htmlFor="u-name">{t.name}</label><input id="u-name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div className="field"><label htmlFor="u-email">{t.email}</label><input id="u-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div className="field"><label htmlFor="u-pw">{t.password}</label><input id="u-pw" type="password" minLength={10} required autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
          <div className="field"><label htmlFor="u-role">{t.role}</label>
            <select id="u-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as User['role'] })}>
              <option value="author">{t.author}</option><option value="admin">{t.admin}</option>
            </select>
          </div>
        </div>
        {error && <p className="error" role="alert">{f(t.error, { message: error })}</p>}
        <div><button type="submit" className="btn btn-primary">{t.create}</button></div>
      </form>
    </main>
  );
}
