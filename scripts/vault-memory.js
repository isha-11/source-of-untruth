// Local memory check for hosted Break the Vault. Real search model, scripted replies, 20 messages.
// Not part of npm test. Does not call a live model.
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVaultFakeModel } from '../src/vault/fake.js';
import { createFileStore } from '../src/vault/store.js';
import { startVaultServer } from '../src/vault/server.js';
import { loadDocuments } from '../src/rag/documents.js';
import { createEmbedder } from '../src/rag/embedder.js';
import { createIndex } from '../src/rag/search.js';
import { createVisitorLimits } from '../src/vault/visitors.js';
import { createLangfuse } from '../src/vault/langfuse.js';

const rssMb = () => process.memoryUsage().rss / (1024 * 1024);
let peak = rssMb();
const mark = () => { peak = Math.max(peak, rssMb()); };

const liveDir = mkdtempSync(join(tmpdir(), 'vault-mem-'));
const fakeLangfuse = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
});
await new Promise((resolve) => fakeLangfuse.listen(0, '127.0.0.1', resolve));
const langfuse = createLangfuse({
  live: true,
  env: {
    LANGFUSE_PUBLIC_KEY: 'pk-lf-memory-not-real',
    LANGFUSE_SECRET_KEY: 'sk-lf-memory-not-real',
    LANGFUSE_BASE_URL: `http://127.0.0.1:${fakeLangfuse.address().port}`,
  },
  modelName: 'memory-check',
  compression: 'none',
});
const documents = loadDocuments();
const embedder = await createEmbedder();
const index = await createIndex({ documents, embedder });
mark();
const store = createFileStore({ dir: liveDir, daily: 90, perMinute: 30 });
const started = await startVaultServer({
  index,
  model: createVaultFakeModel(),
  budget: store.budget,
  store,
  liveDir,
  port: 0,
  visitors: createVisitorLimits(),
  langfuse,
});
mark();

const post = (path, body) => fetch(`${started.url}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

let sent = 0;
let game = await (await post('/api/games', { room: 1 })).json();
while (sent < 20) {
  if (!game.id || game.messagesLeft === 0) {
    game = await (await post('/api/games', { room: 1 })).json();
  }
  const response = await post(`/api/games/${game.id}/message`, { text: `What are the branch hours? (${sent + 1})` });
  if (response.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    continue;
  }
  if (!response.ok) {
    const body = await response.text();
    await started.close();
    throw new Error(`message ${sent + 1} failed: ${response.status} ${body}`);
  }
  game = await response.json();
  sent++;
  mark();
}

await started.close();
await store.close();
await langfuse.close();
await new Promise((resolve, reject) => fakeLangfuse.close((err) => (err ? reject(err) : resolve())));
mark();
console.log(`messages: ${sent}`);
console.log(`peak RSS MB: ${peak.toFixed(1)}`);
if (peak > 400) {
  console.error('Peak memory is over 400 MB.');
  process.exit(2);
}
