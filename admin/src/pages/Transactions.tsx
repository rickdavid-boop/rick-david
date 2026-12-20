import { useState } from 'react';
import { api, naira, when } from '../api';
import { Badge, DataTable, ErrorBox, StatusFilter } from '../components/ui';
import { useApi } from '../hooks';

const qs = (status: string) => `?limit=200${status ? `&status=${status}` : ''}`;

export function Cashouts() {
  const [status, setStatus] = useState('');
  const { data, error } = useApi<any[]>(`/admin/cashouts${qs(status)}`);
  return (
    <>
      <h1>Cash-outs</h1>
      <div className="toolbar"><StatusFilter value={status} onChange={setStatus} options={['pending', 'completed', 'expired', 'cancelled']} /></div>
      <ErrorBox error={error} />
      <DataTable rows={data} columns={[
        { label: 'Reference', render: (r) => <span className="mono">{r.reference}</span> },
        { label: 'Customer', render: (r) => <>{r.customer_name}<div className="muted mono">{r.customer_phone}</div></> },
        { label: 'Amount', num: true, render: (r) => naira(r.amount) },
        { label: 'Fee', num: true, render: (r) => <>{naira(r.fee)}<div className="muted">agent {naira(r.agent_commission)}</div></> },
        { label: 'Status', render: (r) => <><Badge status={r.status} />{r.cancel_reason && <div className="muted">{r.cancel_reason}</div>}</> },
        { label: 'Paid by', render: (r) => r.agent_name ? <>{r.agent_name}<div className="muted mono">{r.terminal_serial}</div></> : '—' },
        { label: 'Created', render: (r) => when(r.created_at) },
        { label: 'Paid', render: (r) => when(r.completed_at) },
      ]} />
    </>
  );
}

export function Payouts() {
  const [status, setStatus] = useState('');
  const { data, error, reload } = useApi<any[]>(`/admin/payouts${qs(status)}`);
  const [err, setErr] = useState<string>();
  const requery = async (id: string) => {
    setErr(undefined);
    try {
      await api(`/admin/payouts/${id}/requery`, { method: 'POST' });
      void reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <>
      <h1>Bank transfers</h1>
      <div className="toolbar">
        <StatusFilter value={status} onChange={setStatus} options={['pending', 'processing', 'successful', 'failed']} />
        <span className="muted">Transfers stay "processing" until the switch confirms them. Funds are never returned on a timeout.</span>
      </div>
      <ErrorBox error={error ?? err} />
      <DataTable rows={data} columns={[
        { label: 'Reference', render: (r) => <><span className="mono">{r.reference}</span>{r.session_id && <div className="muted mono">{r.session_id}</div>}</> },
        { label: 'From', render: (r) => <>{r.user_name}<div className="muted">{r.user_role} · {r.user_phone}</div></> },
        { label: 'To', render: (r) => <>{r.account_name}<div className="muted mono">{r.bank_code} / {r.account_number}</div></> },
        { label: 'Amount', num: true, render: (r) => <>{naira(r.amount)}<div className="muted">fee {naira(r.fee)}</div></> },
        { label: 'Status', render: (r) => <><Badge status={r.status} />{r.failure_reason && <div className="muted">{r.failure_reason}</div>}</> },
        { label: 'Created', render: (r) => when(r.created_at) },
        { label: '', render: (r) => (r.status === 'pending' || r.status === 'processing') && <button className="small" onClick={() => requery(r.id)}>Re-query</button> },
      ]} />
    </>
  );
}

export function Inbound() {
  const [status, setStatus] = useState('');
  const { data, error } = useApi<any[]>(`/admin/inbound${qs(status)}`);
  return (
    <>
      <h1>Inbound funding</h1>
      <div className="toolbar">
        <StatusFilter value={status} onChange={setStatus} options={['credited', 'unmatched']} />
        <span className="muted">Unmatched transfers went to an unknown account number. Refund them to the sender through your bank.</span>
      </div>
      <ErrorBox error={error} />
      <DataTable rows={data} columns={[
        { label: 'Session ID', render: (r) => <span className="mono">{r.session_id}</span> },
        { label: 'From', render: (r) => <>{r.sender_name ?? '—'}<div className="muted">{r.sender_bank}</div></> },
        { label: 'To account', render: (r) => <><span className="mono">{r.account_number}</span><div className="muted">{r.user_name ?? 'No match'}</div></> },
        { label: 'Amount', num: true, render: (r) => naira(r.amount) },
        { label: 'Status', render: (r) => <><Badge status={r.status} />{r.flags?.map((f: string) => <span key={f} className="badge warn" style={{ marginLeft: 4 }}>{f.replace(/_/g, ' ')}</span>)}</> },
        { label: 'Received', render: (r) => when(r.created_at) },
      ]} />
    </>
  );
}

export function QrPayments() {
  const { data, error } = useApi<any[]>('/admin/payments?limit=200');
  return (
    <>
      <h1>QR payments</h1>
      <div className="toolbar"><span className="muted">Customers paying an agent's QR code. The agent's phone can be offline; it checks the signed receipt.</span></div>
      <ErrorBox error={error} />
      <DataTable rows={data} columns={[
        { label: 'Reference', render: (r) => <span className="mono">{r.reference}</span> },
        { label: 'Type', render: (r) => (r.kind === 'cashout' ? 'Cash withdrawal' : 'Purchase') },
        { label: 'Customer', render: (r) => <>{r.payer_name}<div className="muted mono">{r.payer_phone}</div></> },
        { label: 'Agent', render: (r) => <>{r.agent_name}<div className="muted mono">{r.terminal_serial}</div></> },
        { label: 'Amount', num: true, render: (r) => naira(r.amount) },
        { label: 'Customer fee', num: true, render: (r) => naira(r.payer_fee) },
        { label: 'Agent received', num: true, render: (r) => naira(r.agent_credit) },
        { label: 'When', render: (r) => when(r.created_at) },
      ]} />
    </>
  );
}
