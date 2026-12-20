import { useState } from 'react';
import { naira } from '../api';

interface Point { day: string; cashout: number; cashin: number }

const SERIES = [
  { key: 'cashout' as const, label: 'Cash-out', color: 'var(--series-1)' },
  { key: 'cashin' as const, label: 'Cash-in', color: 'var(--series-2)' },
];

const fmtDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' });
const compact = (kobo: number) => `₦${Intl.NumberFormat('en-NG', { notation: 'compact', maximumFractionDigits: 1 }).format(kobo / 100)}`;

/** Grouped columns, one shared axis, hover tooltip per day, and a table view. */
export function VolumeChart({ data }: { data: Point[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  const W = 720, H = 220, L = 56, R = 8, T = 8, B = 26;
  const max = Math.max(1, ...data.flatMap((d) => [d.cashout, d.cashin]));
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const band = (W - L - R) / data.length;
  const barW = Math.min(14, (band - 10) / 2);
  const y = (v: number) => T + (H - T - B) * (1 - v / top);

  return (
    <div className="chart">
      <div className="toolbar" style={{ marginBottom: 4 }}>
        <div className="legend grow">
          {SERIES.map((s) => <span key={s.key} style={{ ['--c' as any]: s.color }}>{s.label}</span>)}
        </div>
        <button className="linkish" onClick={() => setShowTable((v) => !v)}>{showTable ? 'Show chart' : 'Show table'}</button>
      </div>
      {showTable ? (
        <table>
          <thead><tr><th>Day</th><th className="num">Cash-out</th><th className="num">Cash-in</th></tr></thead>
          <tbody>{data.map((d) => <tr key={d.day}><td>{fmtDay(d.day)}</td><td className="num">{naira(d.cashout)}</td><td className="num">{naira(d.cashin)}</td></tr>)}</tbody>
        </table>
      ) : (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Daily cash-out and cash-in volume, last 14 days" onMouseLeave={() => setHover(null)}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--grid)" />
                <text x={L - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize="11" fill="var(--text-2)">{compact(t)}</text>
              </g>
            ))}
            {data.map((d, i) => {
              const cx = L + band * i + band / 2;
              return (
                <g key={d.day}>
                  {hover === i && <rect x={L + band * i} y={T} width={band} height={H - T - B} fill="var(--grid)" opacity={0.6} />}
                  {SERIES.map((s, j) => {
                    const v = d[s.key];
                    const x = cx + (j === 0 ? -barW - 1 : 1);
                    return v > 0 ? <path key={s.key} d={columnPath(x, y(v), barW, y(0))} fill={s.color} /> : null;
                  })}
                  {(i % 2 === data.length % 2 || data.length <= 7) && (
                    <text x={cx} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--text-2)">{fmtDay(d.day)}</text>
                  )}
                  <rect x={L + band * i} y={T} width={band} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} />
                </g>
              );
            })}
            <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="var(--text-2)" strokeOpacity={0.5} />
          </svg>
          {hover !== null && data[hover] && (
            <div className="tip" style={{ left: `${((L + band * hover + band / 2) / W) * 100}%`, top: `${(T / H) * 100}%` }}>
              <strong>{fmtDay(data[hover].day)}</strong>
              {SERIES.map((s) => (
                <div key={s.key} style={{ display: 'flex', gap: 12, justifyContent: 'space-between' }}>
                  <span><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: s.color, marginRight: 6 }} />{s.label}</span>
                  <span className="num">{naira(data[hover]![s.key])}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Column with a 4px rounded top and a square base. */
function columnPath(x: number, yTop: number, w: number, yBase: number) {
  const r = Math.min(4, w / 2, (yBase - yTop) / 2);
  return `M${x},${yBase}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + w - r}Q${x + w},${yTop} ${x + w},${yTop + r}V${yBase}Z`;
}

function niceStep(raw: number) {
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}
