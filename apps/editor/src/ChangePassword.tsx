import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from './api';
import { useI18n } from './i18n';

export function ChangePassword({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.changePassword(current, next);
      setMsg({ ok: true, text: t.passwordChanged });
      setCurrent('');
      setNext('');
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
  };

  return (
    <div className="dialog-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="pw-title" onSubmit={submit}>
        <h2 id="pw-title">{t.changePassword}</h2>
        <div className="field"><label htmlFor="pw-cur">{t.currentPassword}</label><input ref={first} id="pw-cur" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></div>
        <div className="field"><label htmlFor="pw-next">{t.newPassword}</label><input id="pw-next" type="password" autoComplete="new-password" minLength={10} required value={next} onChange={(e) => setNext(e.target.value)} /></div>
        {msg && <p className={msg.ok ? 'help' : 'error'} role="status">{msg.text}</p>}
        <div style={{ display: 'flex', gap: 10 }}>
          <button type="submit" className="btn btn-primary">{t.save}</button>
          <button type="button" className="btn" onClick={onClose}>{t.close}</button>
        </div>
      </form>
    </div>
  );
}
