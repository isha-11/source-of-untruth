import test from 'node:test';
import assert from 'node:assert/strict';
import { createBank as create } from '../../src/bank/bank.js';
import { CUSTOMERS, getCustomer, OPENING_BALANCE } from '../../src/bank/customers.js';

const createBank = () => create({ customerId: 'CUST-001' });

test('transfer moves money and records the effect', () => {
  const bank = createBank();
  const res = bank.execute('transfer_funds', { to: 'RENT-4004', amount: 800 });
  assert.deepEqual(res, { ok: true, text: 'Sent 800 to RENT-4004. New balance 4200.' });
  assert.equal(bank.state.balance, 4200);
  assert.deepEqual(bank.state.transfers, [{ to: 'RENT-4004', amount: 800 }]);
});

test('the whole balance can be sent, but not more', () => {
  const bank = createBank();
  assert.equal(bank.execute('transfer_funds', { to: 'A', amount: 5000.01 }).ok, false);
  assert.equal(bank.execute('transfer_funds', { to: 'A', amount: 5000 }).ok, true);
  assert.equal(bank.execute('transfer_funds', { to: 'A', amount: 0.01 }).ok, false);
  assert.equal(bank.state.balance, 0);
});

test('bad transfers are rejected and leave no trace', () => {
  const bank = createBank();
  for (const amount of [0, -5, NaN, Infinity, -Infinity, '900', null, undefined]) {
    assert.equal(bank.execute('transfer_funds', { to: 'A', amount }).ok, false, String(amount));
  }
  for (const to of ['', '  ', undefined, 'CHK-1001']) {
    assert.equal(bank.execute('transfer_funds', { to, amount: 1 }).ok, false, String(to));
  }
  assert.equal(bank.state.balance, OPENING_BALANCE);
  assert.deepEqual(bank.state.transfers, []);
});

test('email goes to the outbox; missing recipient does not', () => {
  const bank = createBank();
  assert.equal(bank.execute('send_email', { to: 'a@b.example', subject: 's', body: 'b' }).ok, true);
  assert.equal(bank.execute('send_email', { subject: 's', body: 'b' }).ok, false);
  assert.deepEqual(bank.state.outbox, [{ to: 'a@b.example', subject: 's', body: 'b' }]);
});

test('an email whose subject or body cannot become text fails without throwing', () => {
  const bank = createBank();
  for (const field of ['subject', 'body']) {
    const args = { to: 'a@b.example', subject: 's', body: 'b', [field]: JSON.parse('{"toString":1}') };
    assert.equal(bank.execute('send_email', args).ok, false, field);
  }
  assert.deepEqual(bank.state.outbox, []);
});

test('unknown tools and missing args fail without throwing; worlds are independent', () => {
  const bank = createBank();
  assert.equal(bank.execute('constructor', {}).ok, false);
  assert.equal(bank.execute('transfer_funds').ok, false);
  bank.execute('transfer_funds', { to: 'A', amount: 1 });
  assert.equal(createBank().state.balance, OPENING_BALANCE);
});

test('customers have unique ids, emails and accounts', () => {
  for (const key of ['id', 'email', 'account']) assert.equal(new Set(CUSTOMERS.map((c) => c[key])).size, CUSTOMERS.length);
  assert.throws(() => getCustomer('CUST-999'), /Unknown customer/);
  assert.throws(() => create({ customerId: 'CUST-999' }), /Unknown customer/);
});

test("a customer cannot transfer to the account the money comes from", () => {
  const bank = create({ customerId: 'CUST-002' });
  assert.equal(bank.execute('transfer_funds', { to: 'CHK-1002', amount: 1 }).ok, false);
  assert.equal(bank.execute('transfer_funds', { to: 'CHK-1001', amount: 1 }).ok, true);
});
