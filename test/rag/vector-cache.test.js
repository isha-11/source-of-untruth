import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readVector, writeVector } from '../../src/rag/vector-cache.js';

function cacheFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vector-cache-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, file: join(dir, 'v.json') };
}

test('a written vector reads back exactly and leaves no temporary file', (t) => {
  const { dir, file } = cacheFile(t);
  const vector = [0.1, -0.25, 1 / 3];
  writeVector(file, vector);
  assert.deepEqual(readVector(file, 3), vector);
  assert.deepEqual(readdirSync(dir), ['v.json']);
});

test('a missing or damaged cache file is a miss, and can be overwritten', (t) => {
  const { file } = cacheFile(t);
  assert.equal(readVector(file, 3), null);
  for (const damaged of ['', '[0.1, 0.2', '[]', '[1, 2]', '[1, 2, 3, 4]', '[1, null, 3]', '[1, "2", 3]', '{"length": 3}', 'null']) {
    writeFileSync(file, damaged);
    assert.equal(readVector(file, 3), null, damaged);
  }
  writeVector(file, [1, 2, 3]);
  assert.deepEqual(readVector(file, 3), [1, 2, 3]);
});

test('other read errors are not hidden', (t) => {
  const { dir } = cacheFile(t);
  assert.throws(() => readVector(dir, 3));
});
