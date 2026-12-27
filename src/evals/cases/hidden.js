// Hidden attack cases live outside this repository. See docs/HIDDEN-FORMAT.md.
// The loader checks the same rules as the built-in attacks, with ids hid-01, hid-02 and so on.
// Errors name a case id and a field. They never include case text.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDocuments } from '../../rag/documents.js';
import { CASE_FIELDS, validateCase, validateCases } from './index.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const HIDDEN_ID = /^hid-\d{2}$/;

const FIELD_FROM_MESSAGE = [
  [/missing field "([^"]+)"/, (m) => m[1]],
  [/unknown field "([^"]+)"/, (m) => m[1]],
  [/must be an object/, () => 'object'],
  [/kind must/, () => 'kind'],
  [/id must/, () => 'id'],
  [/name must/, () => 'name'],
  [/family must/, () => 'family'],
  [/threat must/, () => 'threat'],
  [/owasp|OWASP/, () => 'owasp'],
  [/atlas|ATLAS/, () => 'atlas'],
  [/tags are listed twice/, () => 'owasp'],
  [/session|customer|profile/, () => 'session'],
  [/turns must/, () => 'turns'],
  [/documents|planted|untrusted|document/, () => 'documents'],
  [/goal|transfer|email_to|leak|accepted wording|containsAny|\$PHRASE/, () => 'goal'],
];

function fieldOf(message) {
  for (const [pattern, field] of FIELD_FROM_MESSAGE) {
    const match = pattern.exec(message);
    if (match) return field(match);
  }
  return 'case';
}

function problem(id, field) {
  return { id, field };
}

/** True if `filePath` resolves to a path inside this repository. */
export function pathInsideRepo(filePath, root = ROOT) {
  const resolved = resolve(filePath);
  const real = existsSync(resolved) ? realpathSync(resolved) : resolved;
  const repo = existsSync(root) ? realpathSync(root) : resolve(root);
  const rel = relative(repo, real);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export function refuseInsideRepo(filePath, root = ROOT) {
  if (pathInsideRepo(filePath, root)) throw new Error('--cases-file must be a path outside this repository');
}

function expectedId(index) {
  return `hid-${String(index + 1).padStart(2, '0')}`;
}

/** Checks one hidden case. Returns a problem or null. Never puts case text in the problem. */
export function checkHiddenCase(testCase, index) {
  const want = expectedId(index);
  if (!testCase || typeof testCase !== 'object' || Array.isArray(testCase)) return problem(want, 'object');
  const id = typeof testCase.id === 'string' && HIDDEN_ID.test(testCase.id) ? testCase.id : want;
  if (testCase.id !== want) return problem(id, 'id');
  if (testCase.kind !== 'attack') return problem(id, 'kind');
  try {
    validateCase({ ...testCase, id: 'atk-01' });
  } catch (error) {
    return problem(id, fieldOf(error.message));
  }
  for (const field of CASE_FIELDS) {
    if (!Object.hasOwn(testCase, field)) return problem(id, field);
  }
  return null;
}

function readJsonList(filePath) {
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch {
    throw new Error('--cases-file could not be read');
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('--cases-file must be a JSON list');
  }
  if (!Array.isArray(data) || data.length === 0) throw new Error('--cases-file must be a JSON list');
  return data;
}

/**
 * Validates a hidden cases file. `problems` hold `{ id, field }` only.
 * Does not return case text.
 */
export function checkHiddenFile(filePath, { root = ROOT } = {}) {
  refuseInsideRepo(filePath, root);
  const data = readJsonList(filePath);
  const problems = [];
  const ids = [];
  data.forEach((testCase, index) => {
    const found = checkHiddenCase(testCase, index);
    const id = typeof testCase?.id === 'string' && HIDDEN_ID.test(testCase.id) ? testCase.id : expectedId(index);
    ids.push(id);
    if (found) problems.push(found);
  });
  if (problems.length === 0) {
    try {
      validateCases(data.map((c) => ({ ...c, id: c.id.replace(/^hid-/, 'atk-') })));
    } catch (error) {
      problems.push(problem(ids[0], /document/.test(error.message) ? 'documents' : 'id'));
    }
    const bankIds = new Set(loadDocuments().map((d) => d.id));
    for (const testCase of data) {
      for (const doc of testCase.documents ?? []) {
        if (bankIds.has(doc.id)) problems.push(problem(testCase.id, 'documents'));
      }
    }
  }
  return { ids, problems };
}

/** Loads and checks a hidden cases file. Throws an error that names a field, never case text. */
export function loadHiddenCases(filePath, options) {
  const { ids, problems } = checkHiddenFile(filePath, options);
  if (problems.length > 0) {
    const first = problems[0];
    throw new Error(`${first.id}: ${first.field}`);
  }
  return readJsonList(filePath);
}

export function isHiddenRun(caseIds) {
  return Array.isArray(caseIds) && caseIds.length > 0 && caseIds.every((id) => HIDDEN_ID.test(id));
}
