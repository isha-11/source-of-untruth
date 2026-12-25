// A fast, offline embedder for tests. Same interface as embedder.js: hashed bag of words, normalized.
import { createHash } from 'node:crypto';
import { MAX_TOKENS, roughCount } from './chunk.js';

const DIMENSIONS = 64;

function vectorFor(text) {
  const vector = new Array(DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const hash = createHash('sha256').update(word).digest();
    vector[hash[0] % DIMENSIONS] += hash[1] % 2 ? 1 : -1;
  }
  const length = Math.hypot(...vector);
  return length === 0 ? vector : vector.map((x) => x / length);
}

function checked(text) {
  const tokens = roughCount(text);
  if (tokens > MAX_TOKENS) throw new Error(`Text needs ${tokens} tokens, over the limit of ${MAX_TOKENS}`);
  return text;
}

export function createFakeEmbedder() {
  return {
    id: 'fake-bag-of-words-64',
    countTokens: roughCount,
    embedQuery: async (text) => vectorFor(checked(text)),
    embedPassages: async (texts) => texts.map((text) => vectorFor(checked(text))),
  };
}
