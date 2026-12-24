import test from "node:test";
import assert from "node:assert/strict";
import { wilson } from "../../src/stats/wilson.js";

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 5e-5, `${actual} is not near ${expected}`);
const EMPTY = { rate: null, low: null, high: null };

test("wilson matches known values", () => {
  for (const [k, n, low, high] of [[1, 2, 0.0945, 0.9055], [1, 1, 0.2065, 1], [0, 1, 0, 0.7935], [0, 10, 0, 0.2775], [5, 10, 0.2366, 0.7634]]) {
    const ci = wilson(k, n);
    assert.equal(ci.rate, k / n);
    near(ci.low, low);
    near(ci.high, high);
  }
});

test("wilson has exact bounds at the extremes, nulls for n = 0, and rejects nonsense", () => {
  assert.equal(wilson(0, 37).low, 0);
  assert.equal(wilson(37, 37).high, 1);
  assert.deepEqual(wilson(0, 0), EMPTY);
  for (const args of [[3, 2], [-1, 2], [0.5, 2], [0, -1], [NaN, 1]]) assert.throws(() => wilson(...args), RangeError);
});

