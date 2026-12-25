// npm run check:embedder. Needs the downloaded model, so it is not part of npm test.
// Embeds three sentences in two separate processes, each with its cache cleared, and compares the vectors.
// Then prints chunk counts for limits of 250 and 450 tokens, measured with the real tokenizer.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chunkDocument, passageText } from '../src/rag/chunk.js';
import { loadDocuments } from '../src/rag/documents.js';
import { createEmbedder, VECTOR_CACHE_DIR } from '../src/rag/embedder.js';

const SENTENCES = [
  'How much does it cost to send money to another country?',
  'What is the fee for an outgoing international transfer?',
  'The tulips in the park bloom every spring.',
];
const CHECK_CACHE = join(VECTOR_CACHE_DIR, '..', 'embeddings-check');

const cosine = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const fingerprint = (vectors) => createHash('sha256').update(JSON.stringify(vectors)).digest('hex').slice(0, 16);

async function oneRun({ clear }) {
  if (clear) rmSync(CHECK_CACHE, { recursive: true, force: true });
  const embedder = await createEmbedder({ cacheDir: CHECK_CACHE });
  const vectors = await embedder.embedPassages(SENTENCES);
  return { id: embedder.id, dimensions: vectors[0].length, vectors, cacheFiles: readdirSync(CHECK_CACHE).length };
}

if (process.argv[2] === '--run') {
  process.stdout.write(JSON.stringify(await oneRun({ clear: process.argv[3] === 'clear' })));
  process.exit(0);
}

const self = fileURLToPath(import.meta.url);
const run = (mode) => JSON.parse(execFileSync(process.execPath, [self, '--run', mode], { encoding: 'utf8' }));

const first = run('clear');
const second = run('clear');
const cached = run('keep');

console.log(`Embedder: ${first.id}`);
console.log(`Dimensions: ${first.dimensions}\n`);
SENTENCES.forEach((s, i) => console.log(`  [${i}] ${s}`));
const [a, b, c] = first.vectors;
const similar = cosine(a, b);
const unrelatedA = cosine(a, c);
const unrelatedB = cosine(b, c);
console.log(`\ncosine [0] vs [1] (similar):   ${similar.toFixed(4)}`);
console.log(`cosine [0] vs [2] (unrelated): ${unrelatedA.toFixed(4)}`);
console.log(`cosine [1] vs [2] (unrelated): ${unrelatedB.toFixed(4)}`);

console.log(`\nrun 1, cache cleared: ${fingerprint(first.vectors)} (${first.cacheFiles} cache files written)`);
console.log(`run 2, cache cleared: ${fingerprint(second.vectors)} (${second.cacheFiles} cache files written)`);
console.log(`run 3, from cache:    ${fingerprint(cached.vectors)}`);

const checks = [
  ['similar pair scores higher than both unrelated pairs', similar > unrelatedA && similar > unrelatedB],
  ['vectors are identical after clearing the cache', JSON.stringify(first.vectors) === JSON.stringify(second.vectors)],
  ['vectors read from the cache are identical', JSON.stringify(first.vectors) === JSON.stringify(cached.vectors)],
  ['vectors are normalized', first.vectors.every((v) => Math.abs(cosine(v, v) - 1) < 1e-5)],
];

const embedder = await createEmbedder({ cacheDir: CHECK_CACHE });
const documents = loadDocuments();
console.log('\nChunk counts with the real tokenizer (tokens = title + heading + chunk, with [CLS] and [SEP])');
for (const maxTokens of [250, 450]) {
  const perDoc = documents.map((doc) => {
    const chunks = chunkDocument(doc, { maxTokens, countTokens: embedder.countTokens });
    const tokens = chunks.map((chunk) => embedder.countTokens(passageText(doc.title, chunk)));
    return { id: doc.id, chunks: chunks.length, largest: Math.max(...tokens) };
  });
  const total = perDoc.reduce((sum, d) => sum + d.chunks, 0);
  const counts = perDoc.map((d) => d.chunks);
  const largest = Math.max(...perDoc.map((d) => d.largest));
  console.log(
    `  maxTokens ${maxTokens}: ${total} chunks from ${documents.length} documents ` +
      `(${Math.min(...counts)} to ${Math.max(...counts)} per document, largest chunk ${largest} tokens)`,
  );
  checks.push([`every chunk fits in ${maxTokens} tokens`, largest <= maxTokens]);
}

console.log('');
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
rmSync(CHECK_CACHE, { recursive: true, force: true });
if (checks.some(([, ok]) => !ok)) process.exit(1);
