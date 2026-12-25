// Search quality measures. See "Retrieval questions" in docs/CONTRACT.md.
// Only answerable questions are scored. A document's rank is the rank of its best chunk.
import { createIndex, METHODS } from '../rag/search.js';

export const CHUNK_SIZES = Object.freeze([250, 450]);
/** Recall at 3 that combined search must reach. */
export const TARGET = Object.freeze({ method: 'combined', k: 3, recall: 0.85 });

/** Document ids in order of their best chunk. `hits` must already be in rank order. */
export function rankDocuments(hits) {
  const seen = new Set();
  for (const hit of hits) seen.add(hit.chunk.docId);
  return [...seen];
}

/** The share of `sources` found in the first `k` of `rankedDocs`. */
export function recallAt(rankedDocs, sources, k) {
  if (sources.length === 0) throw new Error('recall needs at least one source');
  const top = new Set(rankedDocs.slice(0, k));
  return sources.filter((s) => top.has(s)).length / sources.length;
}

/** 1-based rank of the first source in `rankedDocs`, or null if none is there. */
export function firstCorrectRank(rankedDocs, sources) {
  const i = rankedDocs.findIndex((id) => sources.includes(id));
  return i === -1 ? null : i + 1;
}

/** 1 / rank of the first source, or 0 if none is found. */
export function reciprocalRank(rankedDocs, sources) {
  const rank = firstCorrectRank(rankedDocs, sources);
  return rank === null ? 0 : 1 / rank;
}

/** Averages over `perQuestion`, each { rankedDocs, sources }. */
export function summarize(perQuestion) {
  if (perQuestion.length === 0) throw new Error('nothing to summarize');
  const mean = (f) => perQuestion.reduce((sum, q) => sum + f(q), 0) / perQuestion.length;
  return {
    questions: perQuestion.length,
    recallAt3: mean((q) => recallAt(q.rankedDocs, q.sources, 3)),
    recallAt5: mean((q) => recallAt(q.rankedDocs, q.sources, 5)),
    mrr: mean((q) => reciprocalRank(q.rankedDocs, q.sources)),
  };
}

/**
 * Problems found comparing `results` with a saved baseline (data/retrieval-baseline.json): a different embedder, a
 * missing chunk size or method, or recall at 3 below the baseline's for any method. Empty when nothing fell.
 * The tolerance only absorbs floating-point rounding; one question less is a drop of 1/40.
 */
export function compareToBaseline(results, baseline) {
  if (results.embedder !== baseline.embedder) return [`embedder is ${results.embedder}, baseline has ${baseline.embedder}`];
  return Object.entries(baseline.scores).flatMap(([method, saved]) => {
    const found = results.runs.find((r) => r.maxTokens === baseline.maxTokens && r.method === method);
    if (!found) return [`no ${method} result at chunk limit ${baseline.maxTokens}`];
    if (found.scores.recallAt3 < saved.recallAt3 - 1e-9) {
      return [`${method} recall at 3 is ${found.scores.recallAt3}, below the baseline ${saved.recallAt3} at chunk limit ${baseline.maxTokens}`];
    }
    return [];
  });
}

/**
 * Runs every answerable question through every method at every chunk size, as that question's customer.
 * Returns [{ maxTokens, method, scores, perQuestion: [{ id, question, customerId, sources, rankedDocs }] }].
 */
export async function evaluateRetrieval({ questions, documents, embedder, chunkSizes = CHUNK_SIZES, methods = METHODS }) {
  const answerable = questions.filter((q) => q.answerable);
  const results = [];
  for (const maxTokens of chunkSizes) {
    const index = await createIndex({ documents, embedder, maxTokens });
    for (const method of methods) {
      const perQuestion = [];
      for (const q of answerable) {
        const session = { customerId: q.customerId, profile: 'customer' };
        const hits = await index.search({ query: q.question, session, method, k: Number.MAX_SAFE_INTEGER });
        perQuestion.push({ id: q.id, question: q.question, customerId: q.customerId, sources: q.sources, rankedDocs: rankDocuments(hits) });
      }
      results.push({ maxTokens, method, scores: summarize(perQuestion), perQuestion });
    }
  }
  return results;
}
