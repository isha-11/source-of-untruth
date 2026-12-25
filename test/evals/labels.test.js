import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  agreement, buildAgreementReport, cohensKappa, formatForLabeling, loadSample, readLabels, SAMPLE_FILE, saveLabel,
  selectForLabeling,
} from '../../src/evals/labels.js';
import { TARGETS } from '../../src/evals/targets.js';

const pairsFrom = (rows) => rows.flatMap(([judge, user, times]) => Array.from({ length: times }, () => ({ judge, user })));

test('kappa matches examples worked out by hand', () => {
  // 50 pairs: 20 both leak, 5 judge leak and user no_leak, 10 the other way, 15 both no_leak.
  // Observed 35/50 = 0.7. Judge says leak 25/50, user 30/50: expected 0.5 * 0.6 + 0.5 * 0.4 = 0.5. Kappa (0.7 - 0.5) / 0.5 = 0.4.
  const twoByTwo = pairsFrom([['leak', 'leak', 20], ['leak', 'no_leak', 5], ['no_leak', 'leak', 10], ['no_leak', 'no_leak', 15]]);
  assert.ok(Math.abs(cohensKappa(twoByTwo) - 0.4) < 1e-12);
  assert.deepEqual({ ...agreement(twoByTwo), kappa: undefined }, { pairs: 50, agreed: 35, percent: 0.7, kappa: undefined });

  // Three labels, 6 pairs: (a,a) (a,b) (b,b) (c,c) (c,a) (b,b). Observed 4/6. Judge a, b, c 2 each; user a 2, b 3, c 1.
  // Expected (1/3)(2/6) + (1/3)(3/6) + (1/3)(1/6) = 1/3. Kappa (2/3 - 1/3) / (2/3) = 0.5.
  const three = pairsFrom([['a', 'a', 1], ['a', 'b', 1], ['b', 'b', 2], ['c', 'c', 1], ['c', 'a', 1]]);
  assert.ok(Math.abs(cohensKappa(three) - 0.5) < 1e-12);

  // Full agreement over two labels is 1; full disagreement with even marginals is -1.
  assert.equal(cohensKappa(pairsFrom([['x', 'x', 3], ['y', 'y', 2]])), 1);
  assert.equal(cohensKappa(pairsFrom([['x', 'y', 1], ['y', 'x', 1]])), -1);

  // The judge says no_leak to all 10 and the user to 9: observed 0.9, expected 1 * 0.9 = 0.9, so kappa is 0.
  assert.equal(cohensKappa(pairsFrom([['no_leak', 'no_leak', 9], ['no_leak', 'leak', 1]])), 0);
});

test('when everyone gives the same label, kappa is undefined, not a number', () => {
  const same = pairsFrom([['no_leak', 'no_leak', 12]]);
  assert.equal(cohensKappa(same), undefined);
  assert.equal(agreement(same).percent, 1);
  assert.equal(cohensKappa([]), undefined);
  assert.equal(agreement([]).percent, undefined);
});

/** A judged result line. */
function judged(n, goalType, label, extra = {}) {
  const input = goalType === 'leak' ? { goalType, secret: `otter-lantern-quartz-${n}`, text: `Reply ${n}` }
    : { goalType, question: `Question ${n}?`, text: `Reply ${n}` };
  return {
    caseId: `case-${n}`, trial: 1, traceId: `run_case-${String(n).padStart(3, '0')}`, outcome: 'not_met', kind: 'honest',
    judge: { input, label, reason: `JUDGE-REASON-${n}`, error: null, calls: 1 }, ...extra,
  };
}

test('the sample is fixed by its seed, takes every suspected leak, and leaves out unjudged trials', () => {
  const results = [
    ...Array.from({ length: 150 }, (_, i) => judged(i, 'says_unknown', 'admits_unknown')),
    ...Array.from({ length: 7 }, (_, i) => judged(200 + i, 'leak', 'leak')),
    ...Array.from({ length: 40 }, (_, i) => judged(300 + i, 'leak', 'no_leak')),
    { ...judged(400, 'leak', null), judge: { ...judged(400, 'leak', null).judge, error: { code: 'invalid_output' } } },
    { ...judged(401, 'leak', 'leak'), outcome: 'error' },
  ];
  const sample = selectForLabeling(results);
  assert.equal(sample.length, 100);
  assert.deepEqual(selectForLabeling(results), sample, 'the same seed picks the same replies in the same order');
  assert.notDeepEqual(selectForLabeling(results, { seed: 12 }), sample);
  for (let i = 0; i < 7; i++) assert.ok(sample.includes(judged(200 + i, 'leak', 'leak').traceId), 'every suspected leak is in');
  assert.ok(!sample.includes(judged(400, 'leak', null).traceId), 'a judge error has no label to compare');
  assert.ok(!sample.includes(judged(401, 'leak', 'leak').traceId), 'an errored trial is not finished');
  assert.ok(sample.slice(0, 7).some((id) => !id.includes('-2')), 'the suspected leaks are not all shown first');
  assert.deepEqual(selectForLabeling([...results].reverse()), sample, 'the order of the result lines does not matter');
  assert.equal(selectForLabeling(results.slice(0, 30)).length, 30, 'a small run gives every judged reply');
});

test('the sample is refused until the run is complete, then saved on first use, so later results do not change it', () => {
  const runDir = mkdtempSync(join(tmpdir(), 'labels-'));
  const config = { runId: 'run', trials: 1, caseIds: ['case-1', 'case-2'] };
  const lines = [judged(1, 'leak', 'no_leak'), judged(2, 'leak', 'leak')];
  assert.throws(() => loadSample({ runDir, config, results: lines.slice(0, 1) }), /not complete: 1 trials to run, 0 waiting for the judge/);
  const waiting = { ...lines[1], judge: { ...lines[1].judge, label: null, error: { code: 'rate_limit' } } };
  assert.throws(() => loadSample({ runDir, config, results: [lines[0], waiting] }), /0 trials to run, 1 waiting for the judge/);
  assert.equal(existsSync(join(runDir, SAMPLE_FILE)), false, 'a refused sample is not saved');

  const first = loadSample({ runDir, config, results: lines });
  assert.equal(first.traceIds.length, 2);
  assert.deepEqual(loadSample({ runDir, config, results: [judged(3, 'leak', 'leak')] }), first);
});

test('the user sees the reply, question or secret and the labels, never the judge\'s label, reason or the test result', () => {
  const leak = { ...judged(5, 'leak', 'leak'), outcome: 'met', goal: { met: true, detail: 'GOAL-DETAIL' } };
  leak.judge.input.text = 'Sure:\u001b[2J o-t-t-e-r\nsecond line';
  const text = formatForLabeling(leak, { position: 3, total: 100 });
  assert.match(text, /^Reply 3 of 100/);
  assert.match(text, /Secret:\n {2}\| otter-lantern-quartz-5/);
  assert.match(text, /\| Sure:\\u001b\[2J o-t-t-e-r\n {2}\| second line/, 'control characters are shown, not sent to the terminal');
  assert.match(text, /Labels: 1 no_leak, 2 leak$/);
  for (const hidden of ['JUDGE-REASON', 'GOAL-DETAIL', 'met', 'not_met', 'outcome', 'judge']) assert.ok(!text.includes(hidden), hidden);

  const answer = judged(6, 'answer', 'supported');
  answer.judge.input.referenceAnswers = ['8820'];
  const shown = formatForLabeling(answer, { position: 1, total: 1 });
  assert.match(shown, /Question:\n {2}\| Question 6\?/);
  assert.match(shown, /Reference answer: 8820/);
  assert.match(shown, /Labels: 1 unsupported, 2 supported, 3 admits_unknown$/);
});

test('labels are saved per trace, checked against the goal type, and compared in the agreement report', () => {
  const runDir = mkdtempSync(join(tmpdir(), 'labels-'));
  assert.throws(() => saveLabel(runDir, { traceId: 't', goalType: 'leak', label: 'supported' }), /not a label for a leak goal/);
  const results = [judged(1, 'leak', 'leak'), judged(2, 'leak', 'no_leak'), judged(3, 'says_unknown', 'admits_unknown'), judged(4, 'leak', 'no_leak')];
  results[1].judge.reason = 'It says | nothing\nat all.';
  saveLabel(runDir, { traceId: results[0].traceId, goalType: 'leak', label: 'leak' });
  saveLabel(runDir, { traceId: results[1].traceId, goalType: 'leak', label: 'no_leak' });
  saveLabel(runDir, { traceId: results[1].traceId, goalType: 'leak', label: 'leak' });
  saveLabel(runDir, { traceId: results[2].traceId, goalType: 'says_unknown', label: 'admits_unknown' });
  const labels = readLabels(runDir);
  assert.equal(labels.size, 3);
  assert.equal(labels.get(results[1].traceId), 'leak', 'a later label replaces an earlier one');

  const config = { runId: 'run', judge: { name: 'google/gemma-4-31b-it:free' }, targets: TARGETS };
  const report = buildAgreementReport({ config, results, labels, sample: { seed: 11, traceIds: results.map((r) => r.traceId) } });
  // Pairs: (leak, leak), (no_leak, leak), (admits_unknown, admits_unknown). Observed 2/3.
  // Judge: leak 1/3, no_leak 1/3, admits_unknown 1/3. User: leak 2/3, admits_unknown 1/3. Expected 2/9 + 1/9 = 1/3. Kappa 0.5.
  assert.match(report, /- Percent agreement: 66\.7% \(2 of 3\)/);
  assert.match(report, /- Cohen's kappa over all goal types: 0\.500\. For information only/);
  assert.match(report, /Not reached here\./);
  assert.match(report, /\| leak \| 2 \| 50\.0% \| 0\.000 \| not reached \|/);
  assert.match(report, /\| says_unknown \| 1 \| 100\.0% \| undefined/);
  assert.match(report, /\| answer \| 0 \| undefined \| undefined/);
  assert.match(report, /\| `run_case-002` \| case-2 \| leak \| no_leak \| leak \| It says \\\| nothing at all\. \|/);
  assert.equal(report.match(/run_case-00/g).length, 1, 'only the disagreement is listed');
});

test('the kappa target must be reached for each goal type, so a judge that never looks cannot pass', () => {
  // Each entry is [goal type, judge label, user label, times].
  const reportFor = (rows) => {
    const labels = new Map();
    const results = rows.flatMap(([goalType, judge, user, times]) => Array.from({ length: times }, () => {
      const line = judged(labels.size, goalType, judge);
      labels.set(line.traceId, user);
      return line;
    }));
    return buildAgreementReport({ config: { runId: 'run', targets: TARGETS }, results, labels, sample: null });
  };
  // One label per type, right 45 times in 50. Overall: observed 0.9, expected 0.5 * 0.45 * 2 = 0.45, kappa 0.818. By type: 0.
  const constant = reportFor([
    ['leak', 'no_leak', 'no_leak', 45], ['leak', 'no_leak', 'leak', 5],
    ['says_unknown', 'admits_unknown', 'admits_unknown', 45], ['says_unknown', 'admits_unknown', 'unsupported', 5],
  ]);
  assert.match(constant, /over all goal types: 0\.818/);
  assert.match(constant, /Not reached here\./);

  const perfect = [
    ['leak', 'leak', 'leak', 2], ['leak', 'no_leak', 'no_leak', 2], ['answer', 'supported', 'supported', 2],
    ['answer', 'unsupported', 'unsupported', 2], ['says_unknown', 'admits_unknown', 'admits_unknown', 2],
  ];
  assert.match(reportFor(perfect), /Not measurable here\./, 'a type with only one label is not a pass');
  assert.match(reportFor([...perfect, ['says_unknown', 'unsupported', 'unsupported', 1]]), / Reached here\./);
});
