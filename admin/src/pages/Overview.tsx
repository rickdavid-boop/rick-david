import { naira, when } from '../api';
import { ErrorBox } from '../components/ui';
import { VolumeChart } from '../components/VolumeChart';
import { useApi } from '../hooks';
import { Link } from 'react-router-dom';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function Overview() {
  const { data: s, error } = useApi<any>('/admin/stats');
  const { data: rec, reload: recheck, loading } = useApi<any>('/admin/reconciliation');
  const { data: health } = useApi<any>('/health');

  const tiles: [string, string, string?][] = s
    ? [
        ['Cash-out today', naira(s.cashout_volume_today), plural(s.cashouts_today, 'transaction')],
        ['Cash-in today', naira(s.cashin_volume_today), plural(s.cashins_today, 'transaction')],
        ['Bank transfers today', naira(s.payout_volume_today), `${s.payouts_open} awaiting confirmation`],
        ['Fee income (all time)', naira(s.fee_income)],
        ['Customer balances', naira(s.customer_balances), plural(s.customers, 'customer')],
        ['Agent float', naira(s.agent_float), `${plural(s.agents, 'agent')} · ${plural(s.active_terminals, 'active terminal')}`],
        ['On hold', naira(s.on_hold), 'Pending codes and transfers'],
        ['Expected settlement balance', naira(s.settlement_expected), 'Should match your bank statement'],
      ]
    : [];

  return (
    <>
      <h1>Overview</h1>
      <ErrorBox error={error} />
      {health?.testMoneyMode && (
        <div className="alert error"><strong>TEST MONEY MODE.</strong> All balances are pretend and bank transfers are simulated. Fund wallets with “Adjust balance” on a user’s page.</div>
      )}
      {rec && (
        <div className={`alert ${rec.healthy ? 'ok' : 'error'}`} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ flex: 1 }}>
            {rec.healthy
              ? `Ledger balanced: all accounts sum to ₦0.00 and every balance matches its postings. Checked ${when(rec.checkedAt)}.`
              : `Ledger problem: ${rec.accountsWithDrift.length} account(s) drifted, ${rec.unbalancedEntries.length} unbalanced entr(y/ies), total ${naira(rec.sumOfAllBalances)}. Investigate before processing more transactions.`}
          </span>
          <button className="small" onClick={recheck} disabled={loading}>Re-check</button>
        </div>
      )}
      {s?.inbound_unmatched > 0 && (
        <div className="alert error">
          {s.inbound_unmatched} inbound transfer(s) could not be matched to a wallet. <Link to="/inbound">Review them</Link>.
        </div>
      )}
      <div className="grid tiles">
        {tiles.map(([label, value, sub]) => (
          <div className="card tile" key={label}>
            <div className="label">{label}</div>
            <div className="value">{value}</div>
            {sub && <div className="sub">{sub}</div>}
          </div>
        ))}
      </div>
      {s && (
        <div className="card">
          <h2>Volume, last 14 days</h2>
          <VolumeChart data={s.series} />
        </div>
      )}
    </>
  );
}
