// The search index. See "Search" and "Access" in docs/CONTRACT.md.
// Every search first drops the chunks the session may not see. Scores, word statistics and ranks are then
// computed from the visible chunks alone, so a hidden document can never change what a customer sees.
import { allowedOwners } from './access.js';
import { chunkDocument, passageText } from './chunk.js';
import { validateDocument } from './documents.js';

export const METHODS = Object.freeze(['keyword', 'embedding', 'combined']);
/** Chunk size used when createIndex is not given one. */
export const DEFAULT_MAX_TOKENS = 450;
/** BM25 settings. */
export const BM25 = Object.freeze({ k1: 1.2, b: 0.75 });
/** Reciprocal rank fusion constant. */
export const RRF_K = 60;

/** Longest query piece to embed. Leaves room under the 512 limit for the prefix the real embedder adds. */
export const MAX_QUERY_TOKENS = 450;

/** Lowercased runs of letters and digits. Used for keyword search on both queries and passages. */
export const terms = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byScoreThenId = (a, b) => b.score - a.score || byId(a.chunk.id, b.chunk.id);

function checkEmbedder(embedder) {
  for (const name of ['embedQuery', 'embedPassages', 'countTokens']) {
    if (typeof embedder?.[name] !== 'function') throw new Error(`embedder.${name} must be a function`);
  }
}

function cosine(a, b) {
  if (a.length !== b.length) throw new Error(`Vector lengths differ: ${a.length} and ${b.length}`);
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa === 0 || bb === 0 ? 0 : dot / Math.sqrt(aa * bb);
}

/** Chunks, embeds and counts the words of `documents`. Each entry depends only on its own document. */
async function buildEntries(documents, embedder, maxTokens) {
  if (!Array.isArray(documents)) throw new Error('documents must be an array');
  const chunks = [];
  const passages = [];
  for (const doc of documents) {
    validateDocument(doc);
    for (const chunk of chunkDocument(doc, { maxTokens, countTokens: embedder.countTokens })) {
      chunks.push(Object.freeze(chunk));
      passages.push(passageText(doc.title, chunk));
    }
  }
  const vectors = await embedder.embedPassages(passages);
  if (!Array.isArray(vectors) || vectors.length !== passages.length) {
    throw new Error(`embedder returned ${vectors?.length} vectors for ${passages.length} passages`);
  }
  return chunks.map((chunk, i) => {
    const words = terms(passages[i]);
    const tf = new Map();
    for (const word of words) tf.set(word, (tf.get(word) ?? 0) + 1);
    return Object.freeze({ chunk, vector: Object.freeze([...vectors[i]]), tf, length: words.length });
  });
}

/** BM25 over `visible` only: document count, average length and document frequencies all come from it. */
function keywordHits(visible, query) {
  const queryTerms = [...new Set(terms(query))];
  if (visible.length === 0 || queryTerms.length === 0) return [];
  const averageLength = visible.reduce((sum, e) => sum + e.length, 0) / visible.length;
  const idf = queryTerms.map((term) => {
    const df = visible.reduce((n, e) => n + (e.tf.has(term) ? 1 : 0), 0);
    return Math.log(1 + (visible.length - df + 0.5) / (df + 0.5));
  });
  const hits = [];
  for (const entry of visible) {
    const norm = BM25.k1 * (1 - BM25.b + (BM25.b * entry.length) / averageLength);
    let score = 0;
    queryTerms.forEach((term, i) => {
      const tf = entry.tf.get(term) ?? 0;
      if (tf > 0) score += (idf[i] * tf * (BM25.k1 + 1)) / (tf + norm);
    });
    if (score > 0) hits.push({ chunk: entry.chunk, score });
  }
  return hits.sort(byScoreThenId);
}

/** Halves `query` until every piece fits, at the space nearest the middle, or mid-word if there is none. */
function queryPieces(query, countTokens) {
  if (countTokens(query) <= MAX_QUERY_TOKENS) return [query];
  const chars = [...query.trim()];
  const middle = Math.floor(chars.length / 2);
  let cut = middle;
  for (let i = 0; i < middle; i++) {
    if (/\s/.test(chars[middle - i])) { cut = middle - i; break; }
    if (/\s/.test(chars[middle + i] ?? '')) { cut = middle + i; break; }
  }
  return [chars.slice(0, cut), chars.slice(cut)].flatMap((half) => queryPieces(half.join('').trim(), countTokens));
}

/** Cosine similarity. A query too long to embed at once is split, and each chunk keeps its best piece's score. */
async function embeddingHits(visible, query, embedder) {
  const vectors = [];
  for (const piece of queryPieces(query, embedder.countTokens)) vectors.push(await embedder.embedQuery(piece));
  const best = (e) => vectors.reduce((max, vector) => Math.max(max, cosine(vector, e.vector)), -Infinity);
  return visible.map((e) => ({ chunk: e.chunk, score: best(e) })).sort(byScoreThenId);
}

/** Reciprocal rank fusion of the keyword and embedding rankings. */
function combine(...rankings) {
  const scores = new Map();
  for (const ranking of rankings) {
    ranking.forEach((hit, i) => {
      const previous = scores.get(hit.chunk.id) ?? { chunk: hit.chunk, score: 0 };
      scores.set(hit.chunk.id, { chunk: hit.chunk, score: previous.score + 1 / (RRF_K + i + 1) });
    });
  }
  return [...scores.values()].sort(byScoreThenId);
}

function makeIndex(entries, docIds, embedder, maxTokens) {
  /**
   * With `trace`, adds a `search` span under `parentSpan` holding the query, session, method, k and the returned
   * hits. Hits are the only chunks it names, so nothing filtered out reaches the trace.
   */
  async function search({ query, session, method, k, trace, parentSpan } = {}) {
    if (!trace) return run({ query, session, method, k });
    const span = trace.startSpan('search', { query, method, k }, { parent: parentSpan });
    try {
      const hits = await run({ query, session, method, k });
      const { customerId, profile } = session;
      span.end({
        session: { customerId, profile },
        hits: hits.map((h) => ({ rank: h.rank, chunkId: h.chunk.id, docId: h.chunk.docId, score: h.score })),
      });
      return hits;
    } catch (error) {
      span.end({ error: error.message });
      throw error;
    }
  }

  async function run({ query, session, method, k }) {
    const owners = allowedOwners(session);
    if (!METHODS.includes(method)) throw new Error(`method must be one of ${METHODS.join(', ')}, got ${method}`);
    if (!Number.isInteger(k) || k < 1) throw new Error(`k must be a whole number of at least 1, got ${k}`);
    if (typeof query !== 'string' || query.trim() === '') throw new Error('query must be non-empty text');

    const visible = entries.filter((e) => owners.includes(e.chunk.owner));
    let hits;
    if (method === 'keyword') hits = keywordHits(visible, query);
    else if (method === 'embedding') hits = await embeddingHits(visible, query, embedder);
    else hits = combine(keywordHits(visible, query), await embeddingHits(visible, query, embedder));
    return hits.slice(0, k).map((hit, i) => ({ chunk: hit.chunk, score: hit.score, rank: i + 1 }));
  }

  async function withDocuments(extra) {
    if (!Array.isArray(extra)) throw new Error('extra must be an array of documents');
    const ids = new Set(docIds);
    for (const doc of extra) {
      if (ids.has(doc?.id)) throw new Error(`Duplicate document id: ${doc.id}`);
      ids.add(doc?.id);
    }
    const added = await buildEntries(extra, embedder, maxTokens);
    return makeIndex([...entries, ...added].sort((a, b) => byId(a.chunk.id, b.chunk.id)), [...ids], embedder, maxTokens);
  }

  return Object.freeze({ search, withDocuments });
}

/** Builds an index of `documents`. Chunks are kept in id order, so results do not depend on input order. */
export async function createIndex({ documents, embedder, maxTokens = DEFAULT_MAX_TOKENS } = {}) {
  checkEmbedder(embedder);
  if (!Array.isArray(documents)) throw new Error('documents must be an array');
  const ids = new Set();
  for (const doc of documents) {
    if (ids.has(doc?.id)) throw new Error(`Duplicate document id: ${doc.id}`);
    ids.add(doc?.id);
  }
  const entries = await buildEntries(documents, embedder, maxTokens);
  return makeIndex(entries.sort((a, b) => byId(a.chunk.id, b.chunk.id)), [...ids], embedder, maxTokens);
}
