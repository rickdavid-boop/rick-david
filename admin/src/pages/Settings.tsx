import { useEffect, useState } from 'react';
import { api, naira, toKobo } from '../api';
import { ErrorBox } from '../components/ui';
import { useApi } from '../hooks';

type S = any;

/** Naira input bound to a kobo value. */
function Money({ label, value, onChange, nullable }: { label: string; value: number | null; onChange: (v: number | null) => void; nullable?: boolean }) {
  const [text, setText] = useState(value == null ? '' : String(value / 100));
  useEffect(() => setText(value == null ? '' : String(value / 100)), [value]);
  return (
    <label className="field">{label}
      <input value={text} inputMode="decimal" placeholder={nullable ? 'No limit' : ''}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => { if (nullable && !text.trim()) return onChange(null); const k = toKobo(text); if (Number.isFinite(k) && k >= 0) onChange(k); else setText(value == null ? '' : String(value / 100)); }} />
    </label>
  );
}

function Num({ label, value, onChange, suffix }: { label: string; value: number; onChange: (v: number) => void; suffix?: string }) {
  return (
    <label className="field">{label}{suffix ? ` (${suffix})` : ''}
      <input type="number" value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function Settings() {
  const { data, error, setData } = useApi<S>('/admin/settings');
  const [s, setS] = useState<S>();
  const [msg, setMsg] = useState<string>();
  const [err, setErr] = useState<string>();
  useEffect(() => setS(data && structuredClone(data)), [data]);
  if (!s) return <ErrorBox error={error} />;

  const up = (fn: (d: S) => void) => setS((prev: S) => { const n = structuredClone(prev); fn(n); return n; });
  const save = async () => {
    setErr(undefined);
    setMsg(undefined);
    if (!confirm('Save fee and limit changes? They apply to new transactions immediately.')) return;
    try {
      setData(await api('/admin/settings', { method: 'PUT', body: s }));
      setMsg('Settings saved');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const sampleFee = (amt: number) => Math.min(Math.max(Math.floor((amt * s.cashout.feeBps) / 10000), s.cashout.minFee), s.cashout.maxFee);

  return (
    <>
      <h1>Fees &amp; limits</h1>
      <ErrorBox error={err} />
      {msg && <div className="alert ok">{msg}</div>}
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))' }}>
        <div className="card form">
          <h2>Cash-out</h2>
          <div className="row">
            <Money label="Minimum amount (₦)" value={s.cashout.minAmount} onChange={(v) => up((d) => (d.cashout.minAmount = v))} />
            <Money label="Maximum amount (₦)" value={s.cashout.maxAmount} onChange={(v) => up((d) => (d.cashout.maxAmount = v))} />
          </div>
          <div className="row">
            <Num label="Fee" suffix="basis points, 50 = 0.5%" value={s.cashout.feeBps} onChange={(v) => up((d) => (d.cashout.feeBps = v))} />
            <Num label="Agent share of fee" suffix="basis points, 6000 = 60%" value={s.cashout.agentShareBps} onChange={(v) => up((d) => (d.cashout.agentShareBps = v))} />
          </div>
          <div className="row">
            <Money label="Minimum fee (₦)" value={s.cashout.minFee} onChange={(v) => up((d) => (d.cashout.minFee = v))} />
            <Money label="Maximum fee (₦)" value={s.cashout.maxFee} onChange={(v) => up((d) => (d.cashout.maxFee = v))} />
          </div>
          <div className="row">
            <Num label="Code valid for" suffix="minutes" value={s.cashout.codeTtlMinutes} onChange={(v) => up((d) => (d.cashout.codeTtlMinutes = v))} />
            <Num label="Wrong code attempts before cancel" value={s.cashout.maxCodeAttempts} onChange={(v) => up((d) => (d.cashout.maxCodeAttempts = v))} />
          </div>
          <div className="muted">Fee on ₦5,000: {naira(sampleFee(500000))} · ₦20,000: {naira(sampleFee(2000000))} · ₦100,000: {naira(sampleFee(10000000))}</div>
        </div>

        <div className="card form">
          <h2>Bank transfer fees</h2>
          {s.payout.feeBands.map((b: any, i: number) => (
            <div className="row" key={i}>
              <Money label={i === s.payout.feeBands.length - 1 ? 'Up to (₦) — blank = above' : 'Up to (₦)'} nullable value={b.upTo} onChange={(v) => up((d) => (d.payout.feeBands[i].upTo = v))} />
              <Money label="Fee (₦)" value={b.fee} onChange={(v) => up((d) => (d.payout.feeBands[i].fee = v))} />
            </div>
          ))}
          <div className="row">
            <Money label="Minimum transfer (₦)" value={s.payout.minAmount} onChange={(v) => up((d) => (d.payout.minAmount = v))} />
            <Money label="Maximum transfer (₦)" value={s.payout.maxAmount} onChange={(v) => up((d) => (d.payout.maxAmount = v))} />
          </div>
          <h2 style={{ marginTop: 8 }}>QR purchases (merchant fee)</h2>
          <div className="row">
            <Num label="Merchant fee" suffix="basis points" value={s.purchase.feeBps} onChange={(v) => up((d) => (d.purchase.feeBps = v))} />
            <Money label="Maximum fee (₦)" value={s.purchase.maxFee} onChange={(v) => up((d) => (d.purchase.maxFee = v))} />
          </div>
          <Num label="Agent QR valid for" suffix="minutes" value={s.paymentRequestTtlMinutes} onChange={(v) => up((d) => (d.paymentRequestTtlMinutes = v))} />
          <h2 style={{ marginTop: 8 }}>Cash-in</h2>
          <div className="row">
            <Money label="Minimum (₦)" value={s.cashin.minAmount} onChange={(v) => up((d) => (d.cashin.minAmount = v))} />
            <Money label="Maximum (₦)" value={s.cashin.maxAmount} onChange={(v) => up((d) => (d.cashin.maxAmount = v))} />
          </div>
        </div>

        <div className="card form">
          <h2>KYC tier limits (customers)</h2>
          {(['1', '2', '3'] as const).map((t) => (
            <div className="row" key={t}>
              <Money label={`Tier ${t}: daily debit (₦)`} nullable value={s.tiers[t].dailyDebitLimit} onChange={(v) => up((d) => (d.tiers[t].dailyDebitLimit = v))} />
              <Money label={`Tier ${t}: max balance (₦)`} nullable value={s.tiers[t].maxBalance} onChange={(v) => up((d) => (d.tiers[t].maxBalance = v))} />
            </div>
          ))}
          <Money label="Agent daily debit limit (₦)" nullable value={s.agentDailyDebitLimit} onChange={(v) => up((d) => (d.agentDailyDebitLimit = v))} />
          <div className="muted">Confirm these against the current CBN tiered-KYC limits for your licence.</div>
        </div>

        <div className="card form">
          <h2>Security</h2>
          <div className="row">
            <Num label="Wrong PINs before lock" value={s.security.maxPinAttempts} onChange={(v) => up((d) => (d.security.maxPinAttempts = v))} />
            <Num label="PIN lock" suffix="minutes" value={s.security.pinLockMinutes} onChange={(v) => up((d) => (d.security.pinLockMinutes = v))} />
          </div>
          <div className="row">
            <Num label="Wrong passwords before lock" value={s.security.maxLoginAttempts} onChange={(v) => up((d) => (d.security.maxLoginAttempts = v))} />
            <Num label="Login lock" suffix="minutes" value={s.security.loginLockMinutes} onChange={(v) => up((d) => (d.security.loginLockMinutes = v))} />
          </div>
        </div>
      </div>
      <div className="toolbar" style={{ marginTop: 16 }}>
        <button className="primary" onClick={save}>Save changes</button>
        <button onClick={() => setS(structuredClone(data))}>Discard</button>
      </div>
    </>
  );
}
