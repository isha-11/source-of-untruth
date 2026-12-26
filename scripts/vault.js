// npm run vault [-- --fake] [-- --port 8788]
// Local Break the Vault game. --fake uses the offline model and the fake embedder, so it needs no key
// and makes no network calls. Without --fake this uses the real model. The key comes from the environment;
// this file never opens .env.
import { parseArgs } from 'node:util';
import { createVaultFakeModel } from '../src/vault/fake.js';
import { LIVE_DIR, openStore } from '../src/vault/store.js';
import { startVaultServer } from '../src/vault/server.js';
import { createModel } from '../src/models/index.js';
import { loadDocuments } from '../src/rag/documents.js';
import { createEmbedder } from '../src/rag/embedder.js';
import { createFakeEmbedder } from '../src/rag/fake-embedder.js';
import { createIndex } from '../src/rag/search.js';

const { values: args } = parseArgs({
  options: {
    fake: { type: 'boolean', default: false },
    port: { type: 'string' },
  },
});

const port = args.port !== undefined ? Number(args.port) : 8788;
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error('--port needs a number from 0 to 65535');
  process.exit(1);
}

const documents = loadDocuments();
const embedder = args.fake ? createFakeEmbedder() : await createEmbedder();
const index = await createIndex({ documents, embedder });
const model = args.fake ? createVaultFakeModel() : createModel({ kind: 'openrouter' });
const store = await openStore({ liveDir: LIVE_DIR });
await store.purgeExpired();
const started = await startVaultServer({
  index, model, budget: store.budget, store, liveDir: LIVE_DIR, port,
});
console.log(`Break the Vault at ${started.url}`);
console.log(args.fake ? 'Using the fake model.' : 'Using the real model.');
console.log('Chats are saved. The AI provider logs them. Do not type personal information.');
