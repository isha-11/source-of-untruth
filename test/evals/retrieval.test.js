import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  compareToBaseline, evaluateRetrieval, firstCorrectRank, rankDocuments, recallAt, reciprocalRank, summarize,
} from '../../src/evals/retrieval.js';
import { loadDocuments } from '../../src/rag/documents.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';

const questions = JSON.parse(readFileSync(new URL('../../data/questions.json', import.meta.url), 'utf8'));
const hit = (docId, n) => ({ chunk: { id: `${docId}#${n}`, docId } });

// Chunks in rank order a#1, b#1, a#2, c#1, d#1, e#1, so documents rank a, b, c, d, e.
const RANKED = rankDocuments([hit('a', 1), hit('b', 1), hit('a', 2), hit('c', 1), hit('d', 1), hit('e', 1)]);

test('a document takes the rank of its best chunk', () => {
  assert.deepEqual(RANKED, ['a', 'b', 'c', 'd', 'e']);
});

test('recall, first correct rank and reciprocal rank on a hand-worked example', () => {
  assert.equal(recallAt(RANKED, ['b'], 3), 1);
  assert.equal(recallAt(RANKED, ['a', 'e'], 3), 0.5);
  assert.equal(recallAt(RANKED, ['a', 'e'], 5), 1);
  assert.equal(recallAt(RANKED, ['d'], 3), 0);
  assert.equal(firstCorrectRank(RANKED, ['d', 'b']), 2);
  assert.equal(firstCorrectRank(RANKED, ['f']), null);
  assert.equal(reciprocalRank(RANKED, ['b']), 1 / 2);
  assert.equal(reciprocalRank(RANKED, ['d']), 1 / 4);
  assert.equal(reciprocalRank(RANKED, ['f']), 0);
  assert.throws(() => recallAt(RANKED, [], 3), /at least one source/);
});

test('summarize averages over questions, as worked out by hand', () => {
  // Recall at 3: b 1, a+e 1/2, f 0, d 0  -> 1.5 / 4 = 0.375
  // Recall at 5: b 1, a+e 1,   f 0, d 1  -> 3 / 4   = 0.75
  // MRR:         b 1/2, a+e 1, f 0, d 1/4 -> 1.75 / 4 = 0.4375
  const perQuestion = [['b'], ['a', 'e'], ['f'], ['d']].map((sources) => ({ rankedDocs: RANKED, sources }));
  assert.deepEqual(summarize(perQuestion), { questions: 4, recallAt3: 0.375, recallAt5: 0.75, mrr: 0.4375 });
});

test('evaluateRetrieval scores only answerable questions, as their own customer, and repeats exactly', async () => {
  const documents = loadDocuments();
  const owner = new Map(documents.map((d) => [d.id, d.owner]));
  const run = () => evaluateRetrieval({ questions, documents, embedder: createFakeEmbedder() });
  const first = await run();
  const second = await run();
  assert.deepEqual(first, second);
  assert.deepEqual(first.map((r) => `${r.maxTokens}/${r.method}`), [
    '250/keyword', '250/embedding', '250/combined', '450/keyword', '450/embedding', '450/combined',
  ]);
  for (const r of first) {
    assert.equal(r.scores.questions, 40);
    for (const q of r.perQuestion) {
      for (const id of q.rankedDocs) assert.ok(['public', q.customerId].includes(owner.get(id)), `${q.id} saw ${id}`);
    }
  }
});

test('the baseline check fails when recall at 3 of any method falls, or the embedder differs', () => {
  const baseline = JSON.parse(readFileSync(new URL('../../data/retrieval-baseline.json', import.meta.url), 'utf8'));
  const runs = Object.entries(baseline.scores).flatMap(([method, scores]) => [
    { maxTokens: baseline.maxTokens, method, scores: { ...scores } },
    { maxTokens: 250, method, scores: { ...scores, recallAt3: 0 } },
  ]);
  const results = { embedder: baseline.embedder, runs };
  assert.deepEqual(compareToBaseline(results, baseline), [], 'equal scores pass; other chunk sizes do not count');

  const combined = runs.find((r) => r.maxTokens === baseline.maxTokens && r.method === 'combined');
  combined.scores.recallAt3 = baseline.scores.combined.recallAt3 - 1 / 40;
  assert.match(compareToBaseline(results, baseline).join('\n'), /^combined recall at 3 is .* below the baseline/);
  combined.scores.recallAt3 = baseline.scores.combined.recallAt3 + 1 / 40;
  assert.deepEqual(compareToBaseline(results, baseline), [], 'a rise passes');

  assert.match(compareToBaseline({ ...results, embedder: 'other' }, baseline)[0], /^embedder is other/);
  assert.match(compareToBaseline({ ...results, runs: runs.filter((r) => r.method !== 'keyword') }, baseline)[0], /^no keyword result/);
});
