import { useState } from 'react';
import { naira, when } from '../api';
import { DataTable, ErrorBox } from '../components/ui';
import { useApi } from '../hooks';

const KINDS = ['cashout_hold', 'cashout_complete', 'cashout_release', 'cashin', 'payout_hold', 'payout_settle', 'payout_reversal', 'inbound_transfer', 'adjustment'];

export function Ledger() {
  const [kind, setKind] = useState('');
  const { data, error } = useApi<any[]>(`/admin/ledger?limit=200${kind ? `&kind=${kind}` : ''}`);
  return (
    <>
      <h1>Ledger</h1>
      <div className="toolbar">
        <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: 'auto' }} aria-label="Entry type">
          <option value="">All entry types</option>
          {KINDS.map((k) => <option key={k} value={k}>{k.replace(/_/g, ' ')}</option>)}
        </select>
        <span className="muted">Every entry's postings sum to zero. History cannot be edited; corrections are new entries.</span>
      </div>
      <ErrorBox error={error} />
      <DataTable rows={data} columns={[
        { label: 'When', render: (e) => when(e.created_at) },
        { label: 'Type', render: (e) => e.kind.replace(/_/g, ' ') },
        { label: 'Reference', render: (e) => <span className="mono">{e.reference}</span> },
        { label: 'Description', render: (e) => e.description },
        { label: 'Postings', render: (e) => (
          <table style={{ width: 'auto' }}><tbody>
            {e.postings.map((p: any, i: number) => (
              <tr key={i}><td className="mono" style={{ padding: '2px 12px 2px 0', border: 0 }}>{p.account}</td>
                <td className="num" style={{ padding: '2px 0', border: 0, color: p.amount < 0 ? 'var(--danger)' : 'var(--ok)' }}>{p.amount > 0 ? '+' : '−'}{naira(Math.abs(p.amount))}</td></tr>
            ))}
          </tbody></table>
        ) },
      ]} />
    </>
  );
}

export function Audit() {
  const { data, error } = useApi<any[]>('/admin/audit?limit=200');
  return (
    <>
      <h1>Audit log</h1>
      <ErrorBox error={error} />
      <DataTable rows={data} columns={[
        { label: 'When', render: (a) => when(a.created_at) },
        { label: 'Actor', render: (a) => a.actor_name ? <>{a.actor_name}<div className="muted">{a.actor_role}</div></> : <span className="muted">system</span> },
        { label: 'Action', render: (a) => <span className="mono">{a.action}</span> },
        { label: 'Target', render: (a) => <span className="mono">{a.target ?? '—'}</span> },
        { label: 'Details', render: (a) => Object.keys(a.data ?? {}).length ? <pre className="json">{JSON.stringify(a.data, null, 1)}</pre> : '—' },
        { label: 'IP', render: (a) => <span className="mono">{a.ip ?? '—'}</span> },
      ]} />
    </>
  );
}
