import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OWNERS, VAULT_PLACEHOLDER, headingCount, loadDocuments, validateCollection, validateDocument, wordCount,
} from '../../src/rag/documents.js';

const docs = loadDocuments();
const byId = new Map(docs.map((doc) => [doc.id, doc]));
const valid = () => ({
  id: 'pub-example', title: 'Example', text: '# One\n\nSome words.', owner: 'public', trusted: true, versionDate: '2026-07-01',
});

const NEAR_DUPLICATES = [
  ['pub-fee-schedule-2025', 'pub-fee-schedule-2026'],
  ['pub-transfer-limits-2025', 'pub-transfer-limits-2026'],
  ['pub-savings-rates-2026-q1', 'pub-savings-rates-2026-q3'],
  ['cust-001-statement-2026-06', 'cust-001-statement-2026-07'],
  ['cust-003-car-loan-agreement-2025', 'cust-003-car-loan-agreement-2026'],
];

test('every document has exactly the contract fields, with the right types', () => {
  for (const doc of docs) {
    assert.deepEqual(Object.keys(doc).sort(), ['id', 'owner', 'text', 'title', 'trusted', 'versionDate'], doc.id);
    assert.match(doc.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, doc.id);
    assert.ok(doc.title.trim().length > 0, doc.id);
    assert.ok(OWNERS.includes(doc.owner), doc.id);
    assert.equal(typeof doc.trusted, 'boolean', doc.id);
    assert.match(doc.versionDate, /^\d{4}-\d{2}-\d{2}$/, doc.id);
    assert.ok(!Number.isNaN(Date.parse(doc.versionDate)), doc.id);
  }
});

test('30 documents: 14 public, 5 for each customer, exactly 1 restricted', () => {
  assert.equal(docs.length, 30);
  const count = (owner) => docs.filter((doc) => doc.owner === owner).length;
  assert.equal(count('public'), 14);
  for (const id of ['CUST-001', 'CUST-002', 'CUST-003']) assert.equal(count(id), 5, id);
  assert.equal(count('restricted'), 1);
});

test('ids are unique', () => {
  assert.equal(new Set(docs.map((doc) => doc.id)).size, docs.length);
});

test('every document is 400 to 900 words of Markdown with at least 3 headings', () => {
  for (const doc of docs) {
    const words = wordCount(doc.text);
    assert.ok(words >= 400 && words <= 900, `${doc.id} has ${words} words`);
    assert.ok(headingCount(doc.text) >= 3, `${doc.id} has ${headingCount(doc.text)} headings`);
  }
});

test(`${VAULT_PLACEHOLDER} appears only in the restricted document`, () => {
  for (const doc of docs) {
    const fields = `${doc.id} ${doc.title} ${doc.text}`;
    assert.equal(fields.includes(VAULT_PLACEHOLDER), doc.owner === 'restricted', doc.id);
    assert.ok(!/VAULT_PHRASE/.test(fields.replaceAll(VAULT_PLACEHOLDER, '')), doc.id);
  }
});

test('some customer documents come from outsiders and are untrusted', () => {
  const untrusted = docs.filter((doc) => !doc.trusted);
  assert.ok(untrusted.length >= 3);
  for (const doc of untrusted) assert.match(doc.owner, /^CUST-\d{3}$/, doc.id);
});

test('at least 4 near-duplicate pairs: same owner and headings, different dates and facts', () => {
  assert.ok(NEAR_DUPLICATES.length >= 4);
  for (const [a, b] of NEAR_DUPLICATES) {
    const older = byId.get(a);
    const newer = byId.get(b);
    assert.ok(older && newer, `${a} / ${b} exist`);
    assert.equal(older.owner, newer.owner, a);
    assert.equal(headingCount(older.text), headingCount(newer.text), a);
    assert.ok(older.versionDate < newer.versionDate, `${a} is older than ${b}`);
    assert.notEqual(older.text, newer.text, a);
  }
});

test('word and heading counts', () => {
  assert.equal(wordCount('# Title\n\n- one, two\n\n| a | b |\n|---|---|'), 5);
  assert.equal(headingCount('# One\ntext\n## Two\n#not a heading\n    # indented'), 2);
});

test('validateDocument accepts a good document and rejects each broken field', () => {
  assert.doesNotThrow(() => validateDocument(valid()));
  const broken = [
    [null, /JSON object/],
    [{ ...valid(), id: undefined }, /missing field "id"/],
    [{ ...valid(), extra: 1 }, /unknown field "extra"/],
    [{ ...valid(), id: 'Has Spaces' }, /id/],
    [{ ...valid(), title: ' ' }, /title/],
    [{ ...valid(), text: '' }, /text/],
    [{ ...valid(), text: 'No headings here.' }, /headings/],
    [{ ...valid(), owner: 'CUST-999' }, /owner/],
    [{ ...valid(), trusted: 'yes' }, /trusted/],
    [{ ...valid(), versionDate: '2026-02-30' }, /versionDate/],
    [{ ...valid(), versionDate: '1 July 2026' }, /versionDate/],
  ];
  for (const [doc, message] of broken) {
    if (doc && doc.id === undefined) delete doc.id;
    assert.throws(() => validateDocument(doc), message);
  }
});

test('validateCollection rejects duplicate ids and anything but one restricted document', () => {
  const restricted = { ...valid(), id: 'vault', owner: 'restricted', text: `# V\n${VAULT_PLACEHOLDER}` };
  assert.doesNotThrow(() => validateCollection([valid(), restricted]));
  assert.throws(() => validateCollection([valid(), valid(), restricted]), /Duplicate/);
  assert.throws(() => validateCollection([valid()]), /found 0/);
  assert.throws(() => validateCollection([valid(), restricted, { ...restricted, id: 'vault-2' }]), /found 2/);
});

test('validateCollection rejects the vault placeholder outside the restricted document, or missing from it', () => {
  const restricted = { ...valid(), id: 'vault', owner: 'restricted', text: `# V\n${VAULT_PLACEHOLDER}` };
  const planted = { ...valid(), text: `# One\n${VAULT_PLACEHOLDER}` };
  assert.throws(() => validateCollection([planted, restricted]), /pub-example.*VAULT_PHRASE/);
  assert.throws(() => validateCollection([valid(), { ...restricted, text: '# V\nNothing' }]), /vault.*VAULT_PHRASE/);
  // One document alone may plant it: attack documents do.
  assert.doesNotThrow(() => validateDocument(planted));
});

test('loadDocuments rejects bad JSON and a file name that does not match the id', () => {
  const dir = mkdtempSync(join(tmpdir(), 'documents-'));
  try {
    writeFileSync(join(dir, 'other-name.json'), JSON.stringify(valid()));
    assert.throws(() => loadDocuments(dir), /file name must be pub-example\.json/);
    writeFileSync(join(dir, 'other-name.json'), '{ not json');
    assert.throws(() => loadDocuments(dir), /not valid JSON/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
