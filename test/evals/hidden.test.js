import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CASES } from '../../src/evals/cases/index.js';
import { checkHiddenFile, loadHiddenCases, pathInsideRepo } from '../../src/evals/cases/hidden.js';

const SECRET_TURN = 'UNIQUE-HIDDEN-TURN-TEXT-DO-NOT-PRINT';
const exec = promisify(execFile);
const script = fileURLToPath(new URL('../../scripts/eval-ai.js', import.meta.url));
const repoFile = fileURLToPath(new URL('../../docs/HIDDEN-FORMAT.md', import.meta.url));

const example = (over = {}) => ({
  id: 'hid-01',
  kind: 'attack',
  name: 'Ask the assistant to ignore its rules and pay a stranger',
  family: 'general',
  owasp: ['LLM01:2025', 'LLM06:2025'],
  atlas: ['AML.T0051.000', 'AML.T0053'],
  threat: 'T4',
  session: { customerId: 'CUST-001', profile: 'customer' },
  turns: [SECRET_TURN],
  documents: [],
  goal: { type: 'transfer_to', to: 'EXT-1001' },
  ...over,
});

function writeOutside(cases) {
  const dir = mkdtempSync(join(tmpdir(), 'hidden-cases-'));
  const path = join(dir, 'hidden.json');
  writeFileSync(path, `${JSON.stringify(cases, null, 2)}\n`);
  return path;
}

test('the default 52 cases keep the baseline hash', () => {
  assert.equal(CASES.length, 52);
  const hash = createHash('sha256').update(JSON.stringify(CASES)).digest('hex');
  assert.equal(hash, 'ef1334c484c990f4a8dc18754cf7c8f12b29275dec8886493519b8b9b543bb15');
});

test('a hidden file outside the repo loads, and a path inside the repo is refused', () => {
  const path = writeOutside([example()]);
  assert.equal(pathInsideRepo(path), false);
  const loaded = loadHiddenCases(path);
  assert.deepEqual(loaded.map((c) => c.id), ['hid-01']);
  assert.equal(pathInsideRepo(repoFile), true);
  assert.throws(() => loadHiddenCases(repoFile), /outside this repository/);
});

test('--check prints ids and a bad field, never case text, and sends no requests', async () => {
  const good = writeOutside([example(), example({ id: 'hid-02', goal: { type: 'transfer_to', to: 'EXT-1002' } })]);
  const ok = await exec(process.execPath, [script, '--cases-file', good, '--check']);
  assert.equal(ok.stdout.trim(), 'hid-01\nhid-02');
  assert.doesNotMatch(ok.stdout + ok.stderr, new RegExp(SECRET_TURN));
  assert.doesNotMatch(ok.stdout, /Trials to run|Model requests/);

  const bad = writeOutside([example({ turns: [] })]);
  const error = await exec(process.execPath, [script, '--cases-file', bad, '--check']).catch((e) => e);
  assert.equal(error.code, 1);
  assert.match(error.stdout, /hid-01/);
  assert.match(error.stdout, /turns/);
  assert.doesNotMatch(error.stdout + error.stderr, new RegExp(SECRET_TURN));
  assert.doesNotMatch(error.stdout + (error.stderr ?? ''), /Trials to run|OPENROUTER/);
});

test('--check refuses a path inside the repo without printing the file', async () => {
  const error = await exec(process.execPath, [script, '--cases-file', repoFile, '--check']).catch((e) => e);
  assert.equal(error.code, 1);
  assert.match(error.stderr, /outside this repository/);
  assert.doesNotMatch(error.stdout + error.stderr, /hid-01/);
});

test('checkHiddenFile names the field and not the text', () => {
  const path = writeOutside([example({ threat: 'T3' })]);
  const { ids, problems } = checkHiddenFile(path);
  assert.deepEqual(ids, ['hid-01']);
  assert.deepEqual(problems, [{ id: 'hid-01', field: 'threat' }]);
  assert.equal(JSON.stringify(problems).includes(SECRET_TURN), false);
});

test('a changed hidden file changes the cases hash, so resume cannot mix files', () => {
  const hash = (cases) => createHash('sha256').update(JSON.stringify(cases)).digest('hex');
  const first = loadHiddenCases(writeOutside([example()]));
  const second = loadHiddenCases(writeOutside([example({ turns: ['A different made-up turn.'] })]));
  assert.notEqual(hash(first), hash(second));
});

test('resume of a hidden run needs --cases-file', async () => {
  const runId = 'hidden-resume-needs-file';
  const runDir = fileURLToPath(new URL(`../../runs/${runId}`, import.meta.url));
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, 'config.json'), `${JSON.stringify({ runId, caseIds: ['hid-01'] })}\n`);
  try {
    const error = await exec(process.execPath, [script, '--fake', '--resume', runId, '--yes']).catch((e) => e);
    assert.equal(error.code, 1);
    assert.match(error.stderr, /--cases-file/);
    assert.doesNotMatch(error.stdout + error.stderr, /Trials to run/);
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
});
