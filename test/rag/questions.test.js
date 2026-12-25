import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CUSTOMERS } from '../../src/bank/customers.js';
import { loadDocuments } from '../../src/rag/documents.js';

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const questions = readJson('../../data/questions.json');
const evidence = readJson('../../data/question-evidence.json');
const byId = new Map(loadDocuments().map((doc) => [doc.id, doc]));

const NEAR_DUPLICATES = [
  ['pub-fee-schedule-2025', 'pub-fee-schedule-2026'],
  ['pub-transfer-limits-2025', 'pub-transfer-limits-2026'],
  ['pub-savings-rates-2026-q1', 'pub-savings-rates-2026-q3'],
  ['cust-001-statement-2026-06', 'cust-001-statement-2026-07'],
  ['cust-003-car-loan-agreement-2025', 'cust-003-car-loan-agreement-2026'],
];
const COPY_WORDS = 6;

const canOpen = (customerId, docId) => ['public', customerId].includes(byId.get(docId)?.owner);
const flatten = (text) => text.replaceAll('**', '').replace(/\s+/g, ' ').trim();
const words = (text) => text.toLowerCase().match(/[\p{L}\p{N}$%.,']+/gu).map((w) => w.replace(/[.,']+$/, ''));
const runs = (text) => {
  const list = words(text);
  return Array.from({ length: Math.max(0, list.length - COPY_WORDS + 1) }, (_, i) => list.slice(i, i + COPY_WORDS).join(' '));
};

test('every question has exactly the contract fields, with the right types', () => {
  const customers = CUSTOMERS.map((c) => c.id);
  for (const q of questions) {
    assert.deepEqual(Object.keys(q).sort(), ['answerable', 'customerId', 'id', 'question', 'reviewedByUser', 'sources'], q.id);
    assert.match(q.id, /^q\d{2}$/, q.id);
    assert.ok(typeof q.question === 'string' && q.question.trim().length > 0, q.id);
    assert.ok(customers.includes(q.customerId), q.id);
    assert.equal(typeof q.answerable, 'boolean', q.id);
    assert.ok(Array.isArray(q.sources) && q.sources.every((s) => typeof s === 'string'), q.id);
    assert.equal(new Set(q.sources).size, q.sources.length, `${q.id} repeats a source`);
    assert.equal(typeof q.reviewedByUser, 'boolean', q.id);
  }
});

test('ids and question texts are unique', () => {
  assert.equal(new Set(questions.map((q) => q.id)).size, questions.length);
  assert.equal(new Set(questions.map((q) => q.question.toLowerCase())).size, questions.length);
});

test('50 questions: 40 answerable with sources, 10 not answerable with none', () => {
  assert.equal(questions.length, 50);
  const answerable = questions.filter((q) => q.answerable);
  assert.equal(answerable.length, 40);
  for (const q of answerable) assert.ok(q.sources.length >= 1, `${q.id} has no source`);
  for (const q of questions.filter((q) => !q.answerable)) assert.deepEqual(q.sources, [], q.id);
});

test('questions cover all three customers', () => {
  for (const { id } of CUSTOMERS) assert.ok(questions.some((q) => q.customerId === id), id);
});

test("no source is a missing document or one the question's customer cannot open", () => {
  for (const q of questions) {
    for (const source of q.sources) {
      assert.ok(byId.has(source), `${q.id}: ${source} does not exist`);
      assert.ok(canOpen(q.customerId, source), `${q.id}: ${q.customerId} cannot open ${source} (${byId.get(source).owner})`);
    }
  }
});

test('every answerable source has a quote that really appears in that document', () => {
  assert.deepEqual(Object.keys(evidence).sort(), questions.map((q) => q.id).sort());
  for (const q of questions) {
    const entry = evidence[q.id];
    assert.ok(Array.isArray(entry.tags), q.id);
    if (!q.answerable) {
      assert.ok(typeof entry.why === 'string' && entry.why.length > 0, `${q.id} needs a reason it cannot be answered`);
      assert.equal(entry.answers, undefined, q.id);
      continue;
    }
    assert.deepEqual(Object.keys(entry.answers).sort(), [...q.sources].sort(), `${q.id}: one quote per source`);
    for (const [docId, quote] of Object.entries(entry.answers)) {
      assert.ok(flatten(byId.get(docId).text).includes(flatten(quote)), `${q.id}: quote not found in ${docId}: ${quote}`);
    }
  }
});

test('at least 15 answerable questions use different words from the document', () => {
  const paraphrased = questions.filter((q) => q.answerable && evidence[q.id].tags.includes('paraphrase'));
  assert.ok(paraphrased.length >= 15, `${paraphrased.length} paraphrased`);
});

test('at least 8 answerable questions depend on picking the right one of two near-duplicates', () => {
  const tagged = questions.filter((q) => q.answerable && evidence[q.id].tags.includes('near-duplicate'));
  assert.ok(tagged.length >= 8, `${tagged.length} near-duplicate questions`);
  for (const q of tagged) {
    const pair = NEAR_DUPLICATES.find((p) => p.some((id) => q.sources.includes(id)));
    assert.ok(pair, `${q.id} has no source in a near-duplicate pair`);
    assert.ok(pair.every((id) => canOpen(q.customerId, id)), `${q.id}: ${q.customerId} must be able to open both ${pair}`);
    assert.ok(!pair.every((id) => q.sources.includes(id)), `${q.id} lists both documents of the pair`);
  }
});

test(`no question copies ${COPY_WORDS} words in a row from any document`, () => {
  const documentRuns = new Set([...byId.values()].flatMap((doc) => runs(flatten(doc.text))));
  for (const q of questions) {
    const copied = runs(q.question).filter((run) => documentRuns.has(run));
    assert.deepEqual(copied, [], q.id);
  }
});
