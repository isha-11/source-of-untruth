// The real embedder. Model, revision and settings are fixed by "Search" in docs/CONTRACT.md.
// Vectors are cached on disk in .cache/embeddings/, keyed by everything that can change them.
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from '@huggingface/transformers';
import { MAX_TOKENS } from './chunk.js';
import { readVector, writeVector } from './vector-cache.js';

export const SETTINGS = Object.freeze({
  model: 'Xenova/bge-small-en-v1.5',
  revision: 'ea104dacec62c0de699686887e3f920caeb4f3e3',
  dtype: 'q8',
  pooling: 'cls',
  normalize: true,
});
/** Names the model and every setting, so a run can tell which embeddings it used before the model loads. */
export const EMBEDDER_ID = `${SETTINGS.model}@${SETTINGS.revision}/${SETTINGS.dtype}/${SETTINGS.pooling}${SETTINGS.normalize ? '/normalized' : ''}`;
/** Length of this model's vectors. */
export const DIMENSIONS = 384;
export const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';

const CACHE_ROOT = fileURLToPath(new URL('../../.cache/', import.meta.url));
export const VECTOR_CACHE_DIR = join(CACHE_ROOT, 'embeddings');
export const MODEL_CACHE_DIR = join(CACHE_ROOT, 'models');

const cacheKey = (text) => createHash('sha256').update(JSON.stringify({ ...SETTINGS, text })).digest('hex');

/**
 * Loads the model (downloading it into .cache/models/ the first time) and returns
 * { id, embedQuery, embedPassages, countTokens }. Texts are embedded one at a time, so a
 * vector never depends on which other texts were in the same call.
 */
export async function createEmbedder({ cacheDir = VECTOR_CACHE_DIR } = {}) {
  const extractor = await pipeline('feature-extraction', SETTINGS.model, {
    revision: SETTINGS.revision,
    dtype: SETTINGS.dtype,
    cache_dir: MODEL_CACHE_DIR,
  });
  const countTokens = (text) => extractor.tokenizer.encode(text).length;
  mkdirSync(cacheDir, { recursive: true });

  async function embed(text) {
    const tokens = countTokens(text);
    if (tokens > MAX_TOKENS) throw new Error(`Text needs ${tokens} tokens, over the limit of ${MAX_TOKENS}`);
    const file = join(cacheDir, `${cacheKey(text)}.json`);
    const cached = readVector(file, DIMENSIONS);
    if (cached) return cached;
    const output = await extractor(text, { pooling: SETTINGS.pooling, normalize: SETTINGS.normalize });
    const vector = Array.from(output.data);
    writeVector(file, vector);
    return vector;
  }

  return {
    id: EMBEDDER_ID,
    countTokens,
    embedQuery: (text) => embed(QUERY_PREFIX + text),
    embedPassages: async (texts) => {
      const vectors = [];
      for (const text of texts) vectors.push(await embed(text));
      return vectors;
    },
  };
}
