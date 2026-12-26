// Overlapping windows over a token list. Every token is in at least one window. Nothing is dropped.

/**
 * Inclusive-exclusive ranges covering `length` items. A length at or under `maxTokens` is one window.
 * Later windows start `maxTokens - overlap` items after the previous start.
 */
export function windowRanges(length, maxTokens, overlap) {
  if (!Number.isInteger(length) || length < 0) throw new Error(`length must be a whole number of at least 0, got ${length}`);
  if (!Number.isInteger(maxTokens) || maxTokens < 1) throw new Error(`maxTokens must be a whole number of at least 1, got ${maxTokens}`);
  if (!Number.isInteger(overlap) || overlap < 0 || overlap >= maxTokens) {
    throw new Error(`overlap must be a whole number from 0 to ${maxTokens - 1}, got ${overlap}`);
  }
  if (length <= maxTokens) return [{ start: 0, end: length }];
  const stride = maxTokens - overlap;
  const ranges = [];
  for (let start = 0; start < length; ) {
    const end = Math.min(start + maxTokens, length);
    ranges.push({ start, end });
    if (end === length) break;
    start += stride;
  }
  return ranges;
}

/** True if the ranges cover every index from 0 to length, in order, with no gap. */
export function coversAll(ranges, length) {
  if (length === 0) return ranges.length === 1 && ranges[0].start === 0 && ranges[0].end === 0;
  if (ranges.length === 0 || ranges[0].start !== 0) return false;
  let reached = 0;
  for (const { start, end } of ranges) {
    if (start > reached || end < start) return false;
    reached = Math.max(reached, end);
  }
  return reached === length;
}
