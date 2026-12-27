import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readVaultMode } from '../../src/vault/mode.js';

test('VAULT_MODE treats missing and blank as scripted, and still rejects an unknown value', () => {
  assert.equal(readVaultMode({ env: {} }), 'scripted');
  assert.equal(readVaultMode({ env: { VAULT_MODE: '' } }), 'scripted');
  assert.equal(readVaultMode({ env: { VAULT_MODE: '   ' } }), 'scripted');
  assert.equal(readVaultMode({ env: { VAULT_MODE: 'scripted' } }), 'scripted');
  assert.equal(readVaultMode({ env: { VAULT_MODE: 'live' } }), 'live');
  assert.throws(
    () => readVaultMode({ env: { VAULT_MODE: 'unknown' } }),
    /VAULT_MODE must be scripted or live/,
  );
});
