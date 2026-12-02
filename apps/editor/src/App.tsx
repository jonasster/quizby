import { useEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { api, type User } from './api';
import { I18nProvider, useI18n } from './i18n';
import { ChangePassword } from './ChangePassword';
import { BankPage } from './pages/BankPage';
import { Login } from './pages/Login';
import { QuizPage } from './pages/QuizPage';
import { PreviewPage } from './preview/Preview';
import { Quizzes } from './pages/Quizzes';
import { Users } from './pages/Users';

function Shell({ user, onLogout, children }: { user: User; onLogout: () => void; children: ReactNode }) {
  const { t, lang, setLang } = useI18n();
  const [pw, setPw] = useState(false);
  return (
    <>
      <header className="app-bar">
        <Link to="/" className="logo" aria-label="Quizby">
          <img src="/quizby-wordmark-small.svg" alt="" />
        </Link>
        <nav className="app-nav" aria-label="Main">
          <NavLink to="/" end>{t.quizzes}</NavLink>
          <NavLink to="/banks">{t.banks}</NavLink>
          {user.role === 'admin' && <NavLink to="/users">{t.users}</NavLink>}
        </nav>
        <button type="button" className="btn btn-small" onClick={() => setPw(true)} title={t.changePassword}>{user.name}</button>
        <button type="button" className="btn btn-small" onClick={() => setLang(lang === 'da' ? 'en' : 'da')}>{t.language}</button>
        <button type="button" className="btn btn-small" onClick={onLogout}>{t.signOut}</button>
      </header>
      {children}
      {pw && <ChangePassword onClose={() => setPw(false)} />}
    </>
  );
}

function AppRoutes() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const location = useLocation();
  useEffect(() => {
    api.me().then((r) => setUser(r.user)).catch(() => setUser(null));
  }, []);

  if (user === undefined) return null;
  // Signed out: the sign-in form on every address, so a deep link still lands on its quiz afterwards.
  if (!user) return <Login onLogin={setUser} />;

  const logout = async () => {
    await api.logout();
    setUser(null);
  };
  const editing = /^\/quizzes\/[^/]+/.test(location.pathname);
  const routes = (
    <Routes>
      <Route path="/" element={<Quizzes />} />
      <Route path="/banks" element={<BankPage />} />
      <Route path="/users" element={user.role === 'admin' ? <Users /> : <Navigate to="/" />} />
      <Route path="/quizzes/:quizId" element={<QuizPage />} />
      <Route path="/quizzes/:quizId/preview" element={<PreviewPage />} />
      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
  );
  return editing ? routes : <Shell user={user} onLogout={logout}>{routes}</Shell>;
}

export function App() {
  return (
    <I18nProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </I18nProvider>
  );
}
