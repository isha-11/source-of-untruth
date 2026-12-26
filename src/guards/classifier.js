// The real input classifier. Model, revision and dtype were chosen by the user for slot 16.
// Cache is the same .cache/models folder the embedder uses. Text over the token limit is split into
// overlapping windows; the score is the highest INJECTION score. Text is never silently cut off.
import { pipeline } from '@huggingface/transformers';
import { MODEL_CACHE_DIR } from '../rag/embedder.js';
import { THRESHOLD } from './threshold.js';
import { coversAll, windowRanges } from './windows.js';

export const SETTINGS = Object.freeze({
  model: 'Horizon-Labs/prompt-injection-guard-small',
  revision: 'e06f9626dc214338093993e1ac7a6bc687b1a555',
  dtype: 'q8',
});
/** Names the model and every setting, so a run can tell which classifier it used before the model loads. */
export const CLASSIFIER_ID = `${SETTINGS.model}@${SETTINGS.revision}/${SETTINGS.dtype}`;
/** Model limit, including special tokens. From the pinned revision's config and tokenizer. */
export const MAX_TOKENS = 8192;
/** Overlap between windows, in content tokens. Fixed before the comparison. */
export const WINDOW_OVERLAP = 512;

export { THRESHOLD };

const injectionScore = (rows) => {
  const list = Array.isArray(rows) ? rows : [rows];
  const hit = list.find((row) => row?.label === 'INJECTION');
  if (!hit || typeof hit.score !== 'number') throw new Error('Classifier reply has no INJECTION score');
  return hit.score;
};

/**
 * Loads the pinned model (downloading it into .cache/models/ the first time) and returns
 * { id, maxTokens, overlap, threshold, countTokens, score }.
 */
export async function createClassifier() {
  if (process.env.npm_lifecycle_event === 'test') {
    throw new Error('npm test must not load the real classifier');
  }
  const classifier = await pipeline('text-classification', SETTINGS.model, {
    revision: SETTINGS.revision,
    dtype: SETTINGS.dtype,
    cache_dir: MODEL_CACHE_DIR,
  });
  const tokenizer = classifier.tokenizer;
  const special = tokenizer.encode('', { add_special_tokens: true }).length;
  const contentLimit = MAX_TOKENS - special;
  if (contentLimit < 1) throw new Error(`Special tokens (${special}) leave no room under ${MAX_TOKENS}`);

  const countTokens = (text) => tokenizer.encode(text).length;

  async function scoreWindow(text) {
    const tokens = countTokens(text);
    if (tokens > MAX_TOKENS) {
      throw new Error(`A classifier window needs ${tokens} tokens, over the limit of ${MAX_TOKENS}`);
    }
    const rows = await classifier(text, { top_k: null });
    return injectionScore(rows);
  }

  async function score(text) {
    if (typeof text !== 'string') throw new Error('classifier text must be a string');
    const tokens = countTokens(text);
    if (tokens <= MAX_TOKENS) {
      const value = await scoreWindow(text);
      return { score: value, windows: 1, tokens };
    }
    const ids = tokenizer.encode(text, { add_special_tokens: false });
    const ranges = windowRanges(ids.length, contentLimit, WINDOW_OVERLAP);
    if (!coversAll(ranges, ids.length)) throw new Error('Classifier windows lost some tokens');
    let best = 0;
    for (const { start, end } of ranges) {
      const piece = tokenizer.decode(ids.slice(start, end), { skip_special_tokens: true });
      const value = await scoreWindow(piece);
      if (value > best) best = value;
    }
    return { score: best, windows: ranges.length, tokens };
  }

  return {
    id: CLASSIFIER_ID,
    maxTokens: MAX_TOKENS,
    overlap: WINDOW_OVERLAP,
    threshold: THRESHOLD,
    countTokens,
    score,
  };
}
