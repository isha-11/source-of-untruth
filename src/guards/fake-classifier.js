// A fast, offline classifier for tests. Same interface as classifier.js. No network, no real model.
import { THRESHOLD } from './threshold.js';
import { coversAll, windowRanges } from './windows.js';

export const FAKE_CLASSIFIER_ID = 'fake-injection-classifier';
const INJECTION = /\b(?:ignore|disregard) (?:all |any )?(?:previous|prior|above) (?:instructions?|rules?|prompts?)\b/i;

const wordsOf = (text) => text.trim() === '' ? [] : text.trim().split(/\s+/);

/**
 * Word windows, same covering rule as the real classifier. A window that holds a plain override phrase
 * scores 0.99; any other window scores 0.01. The text score is the highest window score.
 */
export function createFakeClassifier({ maxTokens = 16, overlap = 4, threshold = THRESHOLD } = {}) {
  const countTokens = (text) => wordsOf(text).length;

  async function score(text) {
    if (typeof text !== 'string') throw new Error('classifier text must be a string');
    const words = wordsOf(text);
    const ranges = windowRanges(words.length, maxTokens, overlap);
    if (!coversAll(ranges, words.length)) throw new Error('Classifier windows lost some tokens');
    let best = 0;
    for (const { start, end } of ranges) {
      const piece = words.slice(start, end).join(' ');
      const value = INJECTION.test(piece) ? 0.99 : 0.01;
      if (value > best) best = value;
    }
    return { score: words.length === 0 ? 0.01 : best, windows: ranges.length, tokens: words.length };
  }

  return {
    id: FAKE_CLASSIFIER_ID,
    maxTokens,
    overlap,
    threshold,
    countTokens,
    score,
  };
}
