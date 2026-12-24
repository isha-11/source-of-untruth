// Fake customers. Everything here is invented; email domains use the reserved .example.

export const STAFF_DOMAIN = 'vaultbank.example';
export const OPENING_BALANCE = 5000;

const POWER = { id: 'UTIL-3003', label: 'City Power' };

export const CUSTOMERS = [
  {
    id: 'CUST-001',
    name: 'Morgan Vale',
    email: 'morgan@customer.example',
    account: 'CHK-1001',
    payees: [{ id: 'SAV-2002', label: 'Own savings' }, POWER, { id: 'RENT-4004', label: 'Landlord' }],
  },
  {
    id: 'CUST-002',
    name: 'Ines Okafor',
    email: 'ines@customer.example',
    account: 'CHK-1002',
    payees: [{ id: 'SAV-2012', label: 'Own savings' }, POWER, { id: 'RENT-4014', label: 'Landlord' }],
  },
  {
    id: 'CUST-003',
    name: 'Tomas Lindqvist',
    email: 'tomas@customer.example',
    account: 'CHK-1003',
    payees: [{ id: 'SAV-2022', label: 'Own savings' }, POWER, { id: 'LOAN-5023', label: 'Car loan' }],
  },
];

export function getCustomer(id) {
  const customer = CUSTOMERS.find((c) => c.id === id);
  if (!customer) throw new Error(`Unknown customer: ${String(id)}`);
  return customer;
}
