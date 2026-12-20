import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, naira, when } from '../api';
import { Badge, DataTable, ErrorBox, Modal } from '../components/ui';
import { useApi } from '../hooks';

export function Users({ role }: { role: 'agent' | 'customer' }) {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const { data, error, reload } = useApi<any[]>(`/admin/users?role=${role}&limit=200${search ? `&q=${encodeURIComponent(search)}` : ''}`);

  return (
    <>
      <h1>{role === 'agent' ? 'Agents' : 'Customers'}</h1>
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); }}>
        <input placeholder="Search name, phone or business" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
        <button>Search</button>
        <span className="grow" />
        {role === 'agent' && <button className="primary" onClick={() => setCreating(true)} type="button">Add agent</button>}
      </form>
      <ErrorBox error={error} />
      <DataTable
        rows={data}
        columns={[
          { label: 'Name', render: (u) => <Link to={`/users/${u.id}`}>{role === 'agent' ? u.business_name ?? u.full_name : u.full_name}</Link> },
          ...(role === 'agent' ? [{ label: 'Owner', render: (u: any) => u.full_name }, { label: 'State', render: (u: any) => u.state ?? '—' }] : []),
          { label: 'Phone', render: (u) => <span className="mono">{u.phone}</span> },
          ...(role === 'customer' ? [{ label: 'KYC tier', render: (u: any) => `Tier ${u.kyc_tier}` }] : []),
          { label: 'Account no.', render: (u) => <span className="mono">{u.account_number ?? '—'}</span> },
          { label: role === 'agent' ? 'Float' : 'Balance', num: true, render: (u) => naira(u.balance) },
          { label: 'Status', render: (u) => <><Badge status={u.status} />{(u.pin_locked || u.login_locked) && <span className="badge warn" style={{ marginLeft: 4 }}>locked</span>}</> },
          { label: 'Joined', render: (u) => when(u.created_at) },
        ]}
      />
      {creating && <CreateAgent onClose={() => setCreating(false)} onDone={() => { setCreating(false); void reload(); }} />}
    </>
  );
}

function CreateAgent({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ businessName: '', fullName: '', phone: '', email: '', state: '', lga: '', address: '', password: '', pin: '' });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const body: Record<string, string> = {};
      for (const [k, v] of Object.entries(f)) if (v.trim()) body[k] = v.trim();
      await api('/admin/agents', { method: 'POST', body });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Add agent" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        <label className="field">Business name<input value={f.businessName} onChange={set('businessName')} required /></label>
        <div className="row">
          <label className="field">Owner full name<input value={f.fullName} onChange={set('fullName')} required /></label>
          <label className="field">Phone<input value={f.phone} onChange={set('phone')} inputMode="tel" required /></label>
        </div>
        <div className="row">
          <label className="field">State<input value={f.state} onChange={set('state')} /></label>
          <label className="field">LGA<input value={f.lga} onChange={set('lga')} /></label>
        </div>
        <label className="field">Shop address<input value={f.address} onChange={set('address')} /></label>
        <label className="field">Email (optional)<input type="email" value={f.email} onChange={set('email')} /></label>
        <div className="row">
          <label className="field">Initial password (8+ chars)<input type="password" value={f.password} onChange={set('password')} minLength={8} required autoComplete="new-password" /></label>
          <label className="field">Initial 4-digit PIN<input value={f.pin} onChange={set('pin')} pattern="\d{4}" maxLength={4} inputMode="numeric" required /></label>
        </div>
        <div className="muted">Share the password and PIN with the agent privately and ask them to change the PIN on first use.</div>
        <div className="actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? 'Creating…' : 'Create agent'}</button>
        </div>
      </form>
    </Modal>
  );
}
