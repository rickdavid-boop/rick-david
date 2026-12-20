import { useEffect, type ReactNode } from 'react';

export function Badge({ status }: { status: string }) {
  const tone: Record<string, string> = {
    active: 'ok', completed: 'ok', successful: 'ok', credited: 'ok',
    pending: 'warn', processing: 'warn', unmatched: 'warn',
    suspended: 'bad', blocked: 'bad', failed: 'bad', closed: 'bad',
    cancelled: 'neutral', expired: 'neutral',
  };
  return <span className={`badge ${tone[status] ?? 'neutral'}`}>{status}</span>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function ErrorBox({ error }: { error?: string }) {
  return error ? <div className="alert error" role="alert">{error}</div> : null;
}

export interface Column<T> {
  label: string;
  render: (row: T) => ReactNode;
  num?: boolean;
}

export function DataTable<T>({ rows, columns, empty = 'Nothing here yet' }: { rows?: T[]; columns: Column<T>[]; empty?: string }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>{columns.map((c) => <th key={c.label} className={c.num ? 'num' : undefined}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {!rows ? (
            <tr><td colSpan={columns.length} className="muted">Loading…</td></tr>
          ) : rows.length === 0 ? (
            <tr><td colSpan={columns.length} className="muted">{empty}</td></tr>
          ) : (
            rows.map((r, i) => (
              <tr key={(r as any).id ?? i}>
                {columns.map((c) => <td key={c.label} className={c.num ? 'num' : undefined}>{c.render(r)}</td>)}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function StatusFilter({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ width: 'auto' }} aria-label="Filter by status">
      <option value="">All statuses</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}
