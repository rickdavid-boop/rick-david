import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { api, getToken, setToken } from './api';
import { Login } from './pages/Login';
import { Overview } from './pages/Overview';
import { Users } from './pages/Users';
import { UserDetail } from './pages/UserDetail';
import { Terminals } from './pages/Terminals';
import { Cashouts, Inbound, Payouts, QrPayments } from './pages/Transactions';
import { Audit, Ledger } from './pages/Ledger';
import { Settings } from './pages/Settings';

const NAV = [
  ['/', 'Overview'],
  ['/agents', 'Agents'],
  ['/customers', 'Customers'],
  ['/terminals', 'Terminals'],
  ['/payments', 'QR payments'],
  ['/cashouts', 'Cash-out codes'],
  ['/transfers', 'Bank transfers'],
  ['/inbound', 'Inbound funding'],
  ['/ledger', 'Ledger'],
  ['/audit', 'Audit log'],
  ['/settings', 'Fees & limits'],
] as const;

export function App() {
  const [authed, setAuthed] = useState(!!getToken());
  useEffect(() => {
    const out = () => setAuthed(false);
    window.addEventListener('auth:logout', out);
    return () => window.removeEventListener('auth:logout', out);
  }, []);

  if (!authed) return <Login onLogin={() => setAuthed(true)} />;

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setToken(null);
    setAuthed(false);
  };

  return (
    <BrowserRouter basename="/admin">
      <div className="shell">
        <nav className="side" aria-label="Main">
          <div className="brand">POS Cash-out<small>Operations console</small></div>
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'}>{label}</NavLink>
          ))}
          <div className="spacer" />
          <button onClick={logout}>Sign out</button>
        </nav>
        <main>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/agents" element={<Users role="agent" />} />
            <Route path="/customers" element={<Users role="customer" />} />
            <Route path="/users/:id" element={<UserDetail />} />
            <Route path="/terminals" element={<Terminals />} />
            <Route path="/payments" element={<QrPayments />} />
            <Route path="/cashouts" element={<Cashouts />} />
            <Route path="/transfers" element={<Payouts />} />
            <Route path="/inbound" element={<Inbound />} />
            <Route path="/ledger" element={<Ledger />} />
            <Route path="/audit" element={<Audit />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}
