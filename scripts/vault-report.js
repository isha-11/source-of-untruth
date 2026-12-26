// npm run vault:report
// Prints code-only scores of saved Break the Vault games, by room.
import { formatReport } from '../src/vault/score.js';
import { listGames, LIVE_DIR } from '../src/vault/store.js';

const dir = process.env.VAULT_LIVE_DIR || LIVE_DIR;
console.log(formatReport(listGames(dir)));
