import { useState, type FormEvent } from 'react';
import { api, setToken } from '../api';
import { ErrorBox } from '../components/ui';

export function Login({ onLogin }: { onLogin: () => void }) {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<{ token: string; user: { role: string } }>('/auth/login', { method: 'POST', body: { phone, password } });
      if (r.user.role !== 'admin') {
        setToken(r.token);
        await api('/auth/logout', { method: 'POST' }).catch(() => {});
        setToken(null);
        throw new Error('This console is for administrators only');
      }
      setToken(r.token);
      onLogin();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="card form" onSubmit={submit}>
        <div>
          <h1 style={{ marginBottom: 4 }}>Admin sign in</h1>
          <div className="muted">POS Cash-out operations console</div>
        </div>
        <ErrorBox error={error} />
        <label className="field">Phone number
          <input value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="username" inputMode="tel" required />
        </label>
        <label className="field">Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
