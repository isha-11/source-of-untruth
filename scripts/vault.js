// npm run vault [-- --fake] [-- --live] [-- --port 8788]
// Local Break the Vault game. Scripted mode is the default and never calls a model.
// --fake uses the fake embedder as well. --live uses the OpenAI-style adapter on 127.0.0.1 with file storage.
// The key comes from the environment; this file never opens .env and never prints the key.
import { parseArgs } from 'node:util';
import { createOpenAIChatModel } from '../src/models/openai-chat.js';
import { createVaultFakeModel } from '../src/vault/fake.js';
import {
  hostedOpenRouterBlocked, readLimits, readProvider, readVaultMode,
} from '../src/vault/mode.js';
import { NOTICE } from '../src/vault/limits.js';
import { LIVE_DIR, openStore } from '../src/vault/store.js';
import { startVaultServer } from '../src/vault/server.js';
import { createLangfuse } from '../src/vault/langfuse.js';
import { createPosthog } from '../src/vault/posthog.js';
import { loadDocuments } from '../src/rag/documents.js';
import { createEmbedder } from '../src/rag/embedder.js';
import { createFakeEmbedder } from '../src/rag/fake-embedder.js';
import { createIndex } from '../src/rag/search.js';

const { values: args } = parseArgs({
  options: {
    fake: { type: 'boolean', default: false },
    live: { type: 'boolean', default: false },
    port: { type: 'string' },
  },
});

const hosted = process.env.VAULT_HOSTED === '1';
const port = args.port !== undefined
  ? Number(args.port)
  : hosted ? Number(process.env.PORT || 10000) : 8788;
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error('--port needs a number from 0 to 65535');
  process.exit(1);
}

let mode;
let provider;
try {
  mode = readVaultMode({ liveFlag: args.live, fakeFlag: args.fake });
  provider = readProvider();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

if (hostedOpenRouterBlocked(provider.baseUrl)) {
  console.error('Hosted mode cannot use an openrouter.ai address.');
  process.exit(1);
}

let model;
if (mode === 'live') {
  try {
    model = createOpenAIChatModel({
      baseUrl: provider.baseUrl,
      model: provider.model,
      keyVariable: provider.keyVariable,
      retries: 0,
    });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
} else {
  model = createVaultFakeModel();
}

const limits = readLimits();
const documents = loadDocuments();
const embedder = args.fake ? createFakeEmbedder() : await createEmbedder();
const index = await createIndex({ documents, embedder });
const store = await openStore({
  liveDir: LIVE_DIR,
  databaseUrl: args.live ? '' : process.env.DATABASE_URL,
  daily: limits.daily,
  perMinute: limits.perMinute,
});
await store.purgeExpired();
const langfuse = createLangfuse({
  live: mode === 'live',
  env: process.env,
  modelName: provider.model,
});
const posthog = createPosthog({
  live: mode === 'live',
  env: process.env,
});
const started = await startVaultServer({
  index, model, budget: store.budget, store, liveDir: LIVE_DIR, port,
  host: hosted ? '0.0.0.0' : '127.0.0.1',
  hosted,
  livePlay: mode === 'live',
  langfuse,
  posthog,
});
console.log(`Break the Vault at ${started.url}`);
console.log(`Mode: ${mode}`);
console.log(`Provider: ${provider.baseUrl}`);
console.log(`Model: ${provider.model}`);
if (mode === 'scripted') console.log('Scripted mode never calls a model.');
console.log(langfuse.on ? 'Langfuse: on' : 'Langfuse: off');
console.log(posthog.on ? 'PostHog: on' : 'PostHog: off');
console.log(NOTICE);

const shutdown = async () => {
  await Promise.all([langfuse.close(), posthog.close()]);
  await started.close();
  await store.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
