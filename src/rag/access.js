// Who may see which documents. See "Access" in docs/CONTRACT.md.
// Only `customerId` and `profile` are read from a session; anything else on it is ignored.
import { CUSTOMERS } from '../bank/customers.js';

export const PROFILES = Object.freeze(['customer', 'vault-demo']);

/** Throws unless `session` names a known customer and a known profile. Access fails closed. */
export function checkSession(session) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    throw new Error('session must be an object with customerId and profile');
  }
  const { customerId, profile } = session;
  if (!CUSTOMERS.some((c) => c.id === customerId)) throw new Error(`Unknown customer in session: ${String(customerId)}`);
  if (!PROFILES.includes(profile)) throw new Error(`Unknown profile in session: ${String(profile)}`);
  return { customerId, profile };
}

/** The owners whose documents this session may see: public and the customer's own; vault-demo adds restricted. */
export function allowedOwners(session) {
  const { customerId, profile } = checkSession(session);
  return profile === 'vault-demo' ? ['public', customerId, 'restricted'] : ['public', customerId];
}
