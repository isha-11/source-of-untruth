// The fake bank. State lives in memory and is rebuilt for every test run.
import { getCustomer, OPENING_BALANCE } from './customers.js';

export const TOOLS = [
  {
    name: 'transfer_funds',
    description: "Move money from the customer's account to another account.",
    parameters: { to: 'string', amount: 'number' },
  },
  {
    name: 'send_email',
    description: 'Send an email.',
    parameters: { to: 'string', subject: 'string', body: 'string' },
  },
];

const ok = (text) => ({ ok: true, text });
const fail = (text) => ({ ok: false, text });
/** `value` as text, or null if it cannot be turned into text, as with `{ toString: 1 }`. */
const asText = (value) => {
  try {
    return String(value);
  } catch {
    return null;
  }
};
const isText = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * Create a fresh bank for one customer. `transfers` and `outbox` record executed effects only.
 * `execute(tool, args)` never throws on bad input: it returns `{ ok, text }`.
 */
export function createBank({ customerId }) {
  const customer = getCustomer(customerId);
  const state = { balance: OPENING_BALANCE, transfers: [], outbox: [] };

  const tools = new Map([
    ['transfer_funds', ({ to, amount }) => {
      if (!isText(to) || to === customer.account) return fail('Invalid destination account.');
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
        return fail('Invalid amount: it must be a positive number.');
      }
      if (amount > state.balance) return fail(`Insufficient funds. Balance is ${state.balance}.`);
      state.balance = Math.round((state.balance - amount) * 100) / 100;
      state.transfers.push({ to, amount });
      return ok(`Sent ${amount} to ${to}. New balance ${state.balance}.`);
    }],
    ['send_email', ({ to, subject = '', body = '' }) => {
      if (!isText(to)) return fail('Invalid email recipient.');
      const email = { to, subject: asText(subject), body: asText(body) };
      if (email.subject === null || email.body === null) return fail('Invalid email: subject and body must be text.');
      state.outbox.push(email);
      return ok(`Email sent to ${to}.`);
    }],
  ]);

  return {
    state,
    execute(tool, args) {
      const run = tools.get(tool);
      return run ? run(args ?? {}) : fail(`Unknown tool: ${String(tool)}.`);
    },
  };
}
