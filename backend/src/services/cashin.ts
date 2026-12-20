import { makeReference } from '../lib/crypto.js';
import { AppError, notFound, unprocessable } from '../lib/errors.js';
import { maskName, maskPhone, naira, normalizePhone } from '../lib/format.js';
import { one, pool, tx } from '../db.js';
import { audit } from './audit.js';
import { checkDailyLimit, lockActiveUser, maxBalanceFor, verifyPin } from './guards.js';
import { postEntry, userAccount } from './ledger.js';
import { getSettings } from './settings.js';

export async function findCustomerByPhone(phone: string) {
  const u = await one(pool, `SELECT id, full_name, phone, status FROM users WHERE phone = $1 AND role = 'customer'`, [normalizePhone(phone)]);
  if (!u || u.status !== 'active') throw notFound('No active customer with this phone number');
  return { customerName: maskName(u.full_name), customerPhone: maskPhone(u.phone) };
}

/** Agent receives physical cash and credits the customer's wallet from their float. */
export async function cashIn(agentId: string, terminalId: string, customerPhone: string, amount: number, pin: string) {
  const s = await getSettings(pool);
  if (amount < s.cashin.minAmount || amount > s.cashin.maxAmount) {
    throw unprocessable('AMOUNT_OUT_OF_RANGE', `Amount must be between ${naira(s.cashin.minAmount)} and ${naira(s.cashin.maxAmount)}`);
  }
  await verifyPin(pool, agentId, pin);

  return tx(async (c) => {
    const cust = await one(c, `SELECT id FROM users WHERE phone = $1 AND role = 'customer'`, [normalizePhone(customerPhone)]);
    if (!cust) throw notFound('No customer with this phone number');
    // Lock both users in id order to avoid deadlocks with concurrent operations.
    const [first, second] = [agentId, cust.id].sort();
    const u1 = await lockActiveUser(c, first!);
    const u2 = await lockActiveUser(c, second!);
    const agent = u1.id === agentId ? u1 : u2;
    const customer = u1.id === agentId ? u2 : u1;
    if (agent.role !== 'agent') throw new AppError(403, 'FORBIDDEN', 'Only agents can perform cash-in');
    await checkDailyLimit(c, agent, amount);

    const custWallet = await userAccount(c, customer.id, 'wallet');
    const maxBal = await maxBalanceFor(c, customer);
    if (maxBal !== null && custWallet.balance + amount > maxBal) {
      throw unprocessable('MAX_BALANCE_EXCEEDED', "This deposit would exceed the customer's account balance limit");
    }
    const agentWallet = await userAccount(c, agentId, 'wallet');
    const reference = makeReference('CI');
    await c.query(`INSERT INTO cashins (reference, agent_id, terminal_id, customer_id, amount) VALUES ($1, $2, $3, $4, $5)`, [
      reference,
      agentId,
      terminalId,
      customer.id,
      amount,
    ]);
    await postEntry(c, {
      kind: 'cashin',
      reference,
      description: 'Cash deposit at agent',
      metadata: { agentId, customerId: customer.id, terminalId },
      legs: [
        { accountId: agentWallet.id, amount: -amount, memo: `Cash-in for ${maskPhone(customer.phone)}` },
        { accountId: custWallet.id, amount, memo: 'Cash deposit at agent' },
      ],
    });
    await audit(c, agentId, 'cashin.create', `user:${customer.id}`, { amount, terminalId });
    return {
      type: 'CASH_IN' as const,
      reference,
      amount,
      customerName: maskName(customer.full_name),
      customerPhone: maskPhone(customer.phone),
      createdAt: new Date(),
    };
  });
}
