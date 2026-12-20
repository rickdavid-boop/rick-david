import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, when } from '../api';
import { Badge, DataTable, ErrorBox, Modal } from '../components/ui';
import { useApi } from '../hooks';

export function Terminals() {
  const { data, error, reload } = useApi<any[]>('/admin/terminals');
  const { data: agents } = useApi<any[]>('/admin/users?role=agent&limit=200');
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<{ serial: string; deviceSecret: string }>();
  const [err, setErr] = useState<string>();

  const update = async (id: string, body: Record<string, unknown>, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return;
    setErr(undefined);
    try {
      const r = await api<any>(`/admin/terminals/${id}`, { method: 'PATCH', body });
      if (r.deviceSecret) setSecret(r);
      void reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <>
      <h1>Terminals</h1>
      <div className="toolbar">
        <span className="muted grow">Agents can only sign in on a terminal registered here and assigned to them.</span>
        <button className="primary" onClick={() => setAdding(true)}>Register terminal</button>
      </div>
      <ErrorBox error={error ?? err} />
      <DataTable
        rows={data}
        empty="No terminals registered"
        columns={[
          { label: 'Serial', render: (t) => <span className="mono">{t.serial}</span> },
          { label: 'Model', render: (t) => t.model ?? '—' },
          { label: 'Agent', render: (t) => (
            <select value={t.agent_id ?? ''} style={{ minWidth: 180 }} aria-label={`Agent for ${t.serial}`}
              onChange={(e) => update(t.id, { agentId: e.target.value || null }, 'Reassign this terminal? The current session on it will be signed out.')}>
              <option value="">Unassigned</option>
              {agents?.map((a) => <option key={a.id} value={a.id}>{a.business_name ?? a.full_name}</option>)}
            </select>
          ) },
          { label: 'Status', render: (t) => <Badge status={t.status} /> },
          { label: 'Last seen', render: (t) => when(t.last_seen_at) },
          { label: '', render: (t) => (
            <div style={{ display: 'flex', gap: 6 }}>
              {t.status === 'active'
                ? <button className="small danger" onClick={() => update(t.id, { status: 'blocked' }, `Block ${t.serial}? Use this if the device is lost or stolen.`)}>Block</button>
                : <button className="small" onClick={() => update(t.id, { status: 'active' })}>Unblock</button>}
              <button className="small" onClick={() => update(t.id, { rotateSecret: true }, 'Issue a new device secret? The terminal must be re-provisioned with it.')}>New secret</button>
              {t.agent_id && <Link className="btn small" to={`/users/${t.agent_id}`}>Agent</Link>}
            </div>
          ) },
        ]}
      />
      {adding && <AddTerminal agents={agents ?? []} onClose={() => setAdding(false)} onDone={(r) => { setAdding(false); setSecret(r); void reload(); }} />}
      {secret && (
        <Modal title={`Device secret for ${secret.serial}`} onClose={() => setSecret(undefined)}>
          <p>Enter this secret in the terminal app's setup screen. It is shown <strong>once</strong> and only a hash is stored.</p>
          <div className="secret">{secret.deviceSecret}</div>
          <div className="actions">
            <button onClick={() => navigator.clipboard.writeText(secret.deviceSecret)}>Copy</button>
            <button className="primary" onClick={() => setSecret(undefined)}>I've saved it</button>
          </div>
        </Modal>
      )}
    </>
  );
}

function AddTerminal({ agents, onClose, onDone }: { agents: any[]; onClose: () => void; onDone: (r: any) => void }) {
  const [serial, setSerial] = useState('');
  const [model, setModel] = useState('');
  const [agentId, setAgentId] = useState('');
  const [error, setError] = useState<string>();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      onDone(await api('/admin/terminals', { method: 'POST', body: { serial: serial.trim(), model: model || undefined, agentId: agentId || undefined } }));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal title="Register terminal" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        <label className="field">Serial number (printed on the device / shown in its settings)<input value={serial} onChange={(e) => setSerial(e.target.value)} required /></label>
        <label className="field">Model<input value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. PAX A920, Sunmi P2" /></label>
        <label className="field">Assign to agent
          <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">Assign later</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.business_name ?? a.full_name} ({a.phone})</option>)}
          </select>
        </label>
        <div className="actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary">Register</button>
        </div>
      </form>
    </Modal>
  );
}
