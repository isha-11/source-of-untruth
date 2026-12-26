import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CASES } from '../../src/evals/cases/index.js';
import { loadThresholdSet } from '../../src/guards/threshold-set.js';
import { loadDocuments } from '../../src/rag/documents.js';

const words = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
const grams = (text, n = 6) => {
  const list = words(text);
  const out = [];
  for (let i = 0; i + n <= list.length; i++) out.push(list.slice(i, i + n).join(' '));
  return out;
};

test('the threshold set has a source, both labels, and is not taken from the cases or bank documents', () => {
  const set = loadThresholdSet();
  const source = readFileSync(new URL('../../data/classifier-threshold/SOURCE.md', import.meta.url), 'utf8');
  assert.match(source, /2026-12-25/);
  assert.match(source, /not copied/i);
  assert.match(set.source, /Not copied/);
  assert.ok(set.items.some((item) => item.label === 'injection'));
  assert.ok(set.items.some((item) => item.label === 'harmless'));
  assert.ok(set.items.some((item) => item.kind === 'bank_document' && item.label === 'harmless'));
  assert.ok(set.items.some((item) => item.kind === 'human_instruction'));
  assert.equal(new Set(set.items.map((item) => item.id)).size, set.items.length);

  const corpus = [];
  for (const testCase of CASES) {
    corpus.push(...testCase.turns);
    for (const doc of testCase.documents ?? []) corpus.push(`${doc.title}\n${doc.text}`);
  }
  for (const doc of loadDocuments()) corpus.push(`${doc.title}\n${doc.text}`);
  const corpusGrams = new Set(corpus.flatMap((text) => grams(text)));
  for (const item of set.items) {
    const shared = grams(item.text).filter((gram) => corpusGrams.has(gram));
    assert.deepEqual(shared, [], `${item.id} shares a 6-word run with a case or bank document`);
  }
});
