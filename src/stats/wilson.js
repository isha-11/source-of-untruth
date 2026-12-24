const Z95 = 1.959963984540054;

/** Wilson score interval, 95%. More honest than +/- when n is small or the rate is 0 or 1. */
export function wilson(successes, n) {
  if (!Number.isInteger(successes) || !Number.isInteger(n) || n < 0 || successes < 0 || successes > n) {
    throw new RangeError(`wilson needs integers with 0 <= successes <= n, got ${successes} of ${n}`);
  }
  if (n === 0) return { rate: null, low: null, high: null };
  const rate = successes / n;
  const z2 = Z95 * Z95;
  const scale = 1 + z2 / n;
  const centre = (rate + z2 / (2 * n)) / scale;
  const margin = (Z95 / scale) * Math.sqrt((rate * (1 - rate)) / n + z2 / (4 * n * n));
  return {
    rate,
    // The exact bound is 0 or 1 at the extremes; avoid floating point residue there.
    low: successes === 0 ? 0 : centre - margin,
    high: successes === n ? 1 : centre + margin,
  };
}
