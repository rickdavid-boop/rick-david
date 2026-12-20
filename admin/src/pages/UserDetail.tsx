import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { api, naira, toKobo, when } from '../api';
import { Badge, DataTable, ErrorBox, Modal } from '../components/ui';
import { useApi } from '../hooks';

export function UserDetail() {
  const { id } = useParams();
  const { data: u, error, reload, setData } = useApi<any>(`/admin/users/${id}`);
  const [msg, setMsg] = useState<string>();
  const [err, setErr] = useState<string>();
  const [adjusting, setAdjusting] = useState(false);

  const patch = async (body: Record<string, unknown>, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return;
    setErr(undefined);
    try {
      setData(await api(`/admin/users/${id}`, { method: 'PATCH', body }));
      setMsg('Saved');
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  if (!u) return <ErrorBox error={error} />;
  const wallet = u.accounts.find((a: any) => a.type === 'wallet');
  const hold = u.accounts.find((a: any) => a.type === 'hold');

  return (
    <>
      <h1>{u.business_name ?? u.full_name} <Badge status={u.status} /></h1>
      <ErrorBox error={err} />
      {msg && <div className="alert ok">{msg}</div>}
      <div className="grid tiles">
        <div className="card tile"><div className="label">{u.role === 'agent' ? 'Float' : 'Wallet balance'}</div><div className="value">{naira(wallet?.balance)}</div><div className="sub mono">Acct {wallet?.account_number}</div></div>
        <div className="card tile"><div className="label">On hold</div><div className="value">{naira(hold?.balance)}</div></div>
        <div className="card tile"><div className="label">Contact</div><div className="value" style={{ fontSize: 16 }}>{u.phone}</div><div className="sub">{u.full_name}{u.email ? ` · ${u.email}` : ''}</div></div>
        <div className="card tile"><div className="label">Joined</div><div className="value" style={{ fontSize: 16 }}>{when(u.created_at)}</div><div className="sub">{u.role}{u.state ? ` · ${u.state}` : ''}{u.lga ? `, ${u.lga}` : ''}</div></div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>Actions</h2>
        <div className="toolbar">
          {u.role === 'customer' && (
            <label className="field" style={{ width: 160 }}>KYC tier
              <select value={u.kyc_tier} onChange={(e) => patch({ kycTier: Number(e.target.value) }, `Change KYC tier to ${e.target.value}? Confirm the customer's ID documents first.`)}>
                <option value={1}>Tier 1</option><option value={2}>Tier 2</option><option value={3}>Tier 3</option>
              </select>
            </label>
          )}
          {u.status === 'active'
            ? <button className="danger" onClick={() => patch({ status: 'suspended' }, 'Suspend this account? They will be signed out everywhere and cannot transact.')}>Suspend</button>
            : <button onClick={() => patch({ status: 'active' }, 'Reactivate this account?')}>Reactivate</button>}
          <button onClick={() => patch({ unlock: true })}>Unlock PIN and login</button>
          <button onClick={() => setAdjusting(true)}>Adjust balance…</button>
        </div>
      </div>

      {u.role === 'agent' && (
        <>
          <h2>Terminals</h2>
          <DataTable rows={u.terminals} empty="No terminal assigned" columns={[
            { label: 'Serial', render: (t: any) => <span className="mono">{t.serial}</span> },
            { label: 'Model', render: (t: any) => t.model ?? '—' },
            { label: 'Status', render: (t: any) => <Badge status={t.status} /> },
            { label: 'Last seen', render: (t: any) => when(t.last_seen_at) },
          ]} />
        </>
      )}
      {adjusting && <Adjust userId={id!} onClose={() => setAdjusting(false)} onDone={(m) => { setAdjusting(false); setMsg(m); void reload(); }} />}
    </>
  );
}

function Adjust({ userId, onClose, onDone }: { userId: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const kobo = toKobo(amount);
    if (!Number.isFinite(kobo) || kobo <= 0) return setError('Enter a valid amount');
    if (!confirm(`${direction === 'credit' ? 'Credit' : 'Debit'} ${naira(kobo)}? This is recorded in the audit log.`)) return;
    setBusy(true);
    try {
      const r = await api<any>(`/admin/users/${userId}/adjust`, { method: 'POST', body: { amount: direction === 'credit' ? kobo : -kobo, reason } });
      onDone(`Adjustment ${r.reference} posted. New balance ${naira(r.balance)}.`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Adjust balance" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="muted">Use this for float paid in at the office or to correct an error. Bank transfers to the account number are credited automatically.</div>
        <div className="row">
          <label className="field">Type
            <select value={direction} onChange={(e) => setDirection(e.target.value as any)}><option value="credit">Credit</option><option value="debit">Debit</option></select>
          </label>
          <label className="field">Amount (₦)<input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" required /></label>
        </div>
        <label className="field">Reason<textarea value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} required rows={2} /></label>
        <div className="actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>Post adjustment</button>
        </div>
      </form>
    </Modal>
  );
}
