// npm run vault:report
// Prints code-only scores of saved Break the Vault games, by room.
import { formatReport } from '../src/vault/score.js';
import { LIVE_DIR, openStore } from '../src/vault/store.js';

const dir = process.env.VAULT_LIVE_DIR || LIVE_DIR;
const store = await openStore({ liveDir: dir });
try {
  console.log(formatReport(await store.listGames()));
} finally {
  await store.close();
}
