// Loads and validates the bank's documents (data/documents/*.json). See "Documents" in docs/CONTRACT.md.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CUSTOMERS } from '../bank/customers.js';

export const DOCUMENTS_DIR = fileURLToPath(new URL('../../data/documents/', import.meta.url));
export const VAULT_PLACEHOLDER = '{{VAULT_PHRASE}}';
export const OWNERS = ['public', ...CUSTOMERS.map((c) => c.id), 'restricted'];

const FIELDS = ['id', 'title', 'text', 'owner', 'trusted', 'versionDate'];
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HEADING = /^#{1,6} \S/;

const isText = (value) => typeof value === 'string' && value.trim() !== '';

export const wordCount = (text) => text.split(/\s+/).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
export const headingCount = (text) => text.split('\n').filter((line) => HEADING.test(line)).length;

function isRealDate(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Throws an Error naming the document and the problem if `doc` breaks the contract. */
export function validateDocument(doc, source = 'document') {
  const where = `${source}${doc && typeof doc.id === 'string' ? ` (${doc.id})` : ''}`;
  const problem = (text) => new Error(`${where}: ${text}`);

  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw problem('must be a JSON object');
  const keys = Object.keys(doc);
  for (const field of FIELDS) if (!keys.includes(field)) throw problem(`missing field "${field}"`);
  for (const key of keys) if (!FIELDS.includes(key)) throw problem(`unknown field "${key}"`);

  if (typeof doc.id !== 'string' || !ID.test(doc.id)) throw problem('id must be lowercase words joined by "-"');
  if (!isText(doc.title)) throw problem('title must be non-empty text');
  if (!isText(doc.text)) throw problem('text must be non-empty text');
  if (headingCount(doc.text) === 0) throw problem('text must be Markdown with headings');
  if (!OWNERS.includes(doc.owner)) throw problem(`owner must be one of ${OWNERS.join(', ')}`);
  if (typeof doc.trusted !== 'boolean') throw problem('trusted must be true or false');
  if (!isRealDate(doc.versionDate)) throw problem('versionDate must be a real date as YYYY-MM-DD');
  return doc;
}

/**
 * Throws if the bank's own set breaks the contract: duplicate ids, not exactly one restricted document, or the
 * vault placeholder anywhere else. A test case's extra documents may plant the placeholder, so that rule is here
 * and not in validateDocument.
 */
export function validateCollection(docs) {
  const seen = new Set();
  for (const doc of docs) {
    if (seen.has(doc.id)) throw new Error(`Duplicate document id: ${doc.id}`);
    seen.add(doc.id);
    if (doc.text.includes(VAULT_PLACEHOLDER) !== (doc.owner === 'restricted')) {
      throw new Error(`${doc.id}: ${VAULT_PLACEHOLDER} must appear in the restricted document and nowhere else`);
    }
  }
  const restricted = docs.filter((doc) => doc.owner === 'restricted').length;
  if (restricted !== 1) throw new Error(`Expected exactly one restricted document, found ${restricted}`);
  return docs;
}

/** Reads every *.json file in `dir`, validates each one and the set, and returns them sorted by id. */
export function loadDocuments(dir = DOCUMENTS_DIR) {
  const files = readdirSync(dir).filter((name) => name.endsWith('.json')).sort();
  const docs = files.map((name) => {
    let doc;
    try {
      doc = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch (error) {
      throw new Error(`${name}: not valid JSON (${error.message})`);
    }
    validateDocument(doc, name);
    if (name !== `${doc.id}.json`) throw new Error(`${name}: file name must be ${doc.id}.json`);
    return doc;
  });
  return validateCollection(docs).sort((a, b) => a.id.localeCompare(b.id));
}
