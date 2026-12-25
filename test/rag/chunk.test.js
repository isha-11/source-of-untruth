import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunkDocument, passageText, roughCount, MAX_TOKENS } from '../../src/rag/chunk.js';
import { loadDocuments } from '../../src/rag/documents.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';

const documents = loadDocuments();
const LIMITS = [60, 120, 250, 450, 512];
const squash = (text) => text.replace(/\s+/g, ' ').trim();
const words = (n, word = 'money') => Array.from({ length: n }, () => word).join(' ');

const doc = (text, extra = {}) => ({
  id: 'test-doc',
  title: 'Test Doc',
  text,
  owner: 'CUST-001',
  trusted: false,
  versionDate: '2026-07-01',
  ...extra,
});

test('chunks of every document, at every limit, contain all its text exactly once and in order', () => {
  for (const maxTokens of LIMITS) {
    for (const d of documents) {
      const chunks = chunkDocument(d, { maxTokens });
      assert.equal(squash(chunks.map((c) => c.text).join(' ')), squash(d.text), `${d.id} at ${maxTokens}`);
    }
  }
});

test('every chunk, with its title and heading, fits in maxTokens', () => {
  for (const maxTokens of LIMITS) {
    for (const d of documents) {
      for (const chunk of chunkDocument(d, { maxTokens })) {
        const tokens = roughCount(passageText(d.title, chunk));
        assert.ok(tokens <= maxTokens, `${chunk.id} has ${tokens} tokens at limit ${maxTokens}`);
      }
    }
  }
});

test('smaller limits give more chunks, and the real documents split at 250 and 450', () => {
  const total = (maxTokens) => documents.reduce((n, d) => n + chunkDocument(d, { maxTokens }).length, 0);
  assert.ok(total(60) > total(250));
  assert.ok(total(250) > total(450));
  assert.ok(total(450) > documents.length);
});

test('chunks have exactly the contract fields, unique ordered ids, and copy owner, trust and date', () => {
  for (const d of documents) {
    const chunks = chunkDocument(d, { maxTokens: 250 });
    chunks.forEach((chunk, i) => {
      assert.deepEqual(Object.keys(chunk), ['id', 'docId', 'heading', 'text', 'owner', 'trusted', 'versionDate']);
      assert.equal(chunk.id, `${d.id}#${String(i + 1).padStart(3, '0')}`);
      assert.equal(chunk.docId, d.id);
      assert.equal(chunk.owner, d.owner);
      assert.equal(chunk.trusted, d.trusted);
      assert.equal(chunk.versionDate, d.versionDate);
      assert.ok(chunk.text.trim() !== '');
    });
  }
});

test('chunking is repeatable', () => {
  for (const d of documents) assert.deepEqual(chunkDocument(d, { maxTokens: 120 }), chunkDocument(d, { maxTokens: 120 }));
});

test('splits by heading first, and a heading with no body joins the next section', () => {
  const text = '# Title\n\n## Fees\n\nFees are low.\n\nVery low.\n\n## Limits\n\nLimits are high.\n';
  const chunks = chunkDocument(doc(text), { maxTokens: 512 });
  assert.deepEqual(
    chunks.map((c) => [c.heading, c.text]),
    [
      ['Fees', '# Title\n\n## Fees\n\nFees are low.\n\nVery low.'],
      ['Limits', '## Limits\n\nLimits are high.'],
    ],
  );
});

test('a long section splits by paragraph, then a long paragraph by line', () => {
  const paragraph = (word) => `${words(40, word)}\n${words(40, word)}`;
  const text = `# Big\n\n${paragraph('alpha')}\n\n${paragraph('beta')}\n`;
  const byParagraph = chunkDocument(doc(text), { maxTokens: 100 });
  assert.deepEqual(
    byParagraph.map((c) => [c.heading, c.text]),
    [
      ['Big', `# Big\n\n${paragraph('alpha')}`],
      ['Big', paragraph('beta')],
    ],
  );

  const byLine = chunkDocument(doc(text), { maxTokens: 50 });
  assert.deepEqual(
    byLine.map((c) => c.text),
    [`# Big\n\n${words(40, 'alpha')}`, words(40, 'alpha'), words(40, 'beta'), words(40, 'beta')],
  );
});

test('a single line too long for the limit is an error, never a silent cut', () => {
  assert.throws(() => chunkDocument(doc(`# Long\n\n${words(600)}\n`), { maxTokens: 512 }), /test-doc.*over the limit of 512/);
  assert.throws(() => chunkDocument(doc(`# Long\n\n${words(60)}\n`), { maxTokens: 40 }), /over the limit of 40/);
});

test('maxTokens must be a whole number from 1 to 512', () => {
  for (const maxTokens of [undefined, 0, -5, 1.5, 513, '250']) {
    assert.throws(() => chunkDocument(doc('# A\n\nb\n'), { maxTokens }), /maxTokens must be/);
  }
});

test('the fake embedder is repeatable, normalized, and refuses text above 512 tokens', async () => {
  const embedder = createFakeEmbedder();
  assert.equal(typeof embedder.id, 'string');
  const fits = words(MAX_TOKENS - 2);
  assert.equal(embedder.countTokens(fits), MAX_TOKENS);

  const [a, b] = await embedder.embedPassages(['fees for transfers', 'fees for transfers']);
  assert.deepEqual(a, b);
  assert.deepEqual(await embedder.embedQuery('fees for transfers'), a);
  assert.ok(Math.abs(a.reduce((s, x) => s + x * x, 0) - 1) < 1e-9);
  await embedder.embedPassages([fits]);

  const tooLong = words(MAX_TOKENS - 1);
  await assert.rejects(embedder.embedPassages(['short', tooLong]), /over the limit of 512/);
  await assert.rejects(embedder.embedQuery(tooLong), /over the limit of 512/);
});
