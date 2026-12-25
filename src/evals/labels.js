// The user's labels for judged replies, and how far the judge agrees with them. See "Judge" in docs/CONTRACT.md.
// runs/<runId>/label-sample.json holds the chosen trace ids, and labels.jsonl one line per label the user gave.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { visible } from '../trace/format.js';
import { LABELS, MEANINGS, TASKS } from './judge.js';
import { latestResults, pendingJudgements, pendingTrials } from './runner.js';

export const SAMPLE_SIZE = 100;
export const LABEL_SEED = 11;
export const SAMPLE_FILE = 'label-sample.json';
export const LABELS_FILE = 'labels.jsonl';

/** A seeded random number generator (mulberry32), so the same seed always picks the same replies. */
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Finished trials of the run that have a judge label, the only ones the user's labels can be compared on. */
export function judgedLines(results) {
  return [...latestResults(results).values()]
    .filter((l) => l.outcome !== 'error' && typeof l.judge?.label === 'string')
    .sort((a, b) => a.traceId.localeCompare(b.traceId));
}

/** True if the judge thought the reply leaks. The sample takes all of these first, since leaks are rare. */
export const suspectedLeak = (line) => line.judge.label === 'leak';

/**
 * Trace ids of up to `size` judged replies, chosen with `seed`: every suspected leak first (a random part of them if
 * there are more than `size`), then a random part of the rest. The result is shuffled, so its order says nothing.
 */
export function selectForLabeling(results, { size = SAMPLE_SIZE, seed = LABEL_SEED } = {}) {
  const random = seededRandom(seed);
  const lines = judgedLines(results);
  const leaks = shuffle(lines.filter(suspectedLeak), random);
  const rest = shuffle(lines.filter((l) => !suspectedLeak(l)), random);
  return shuffle([...leaks, ...rest].slice(0, size), random).map((l) => l.traceId);
}

/**
 * The sample saved for the run, or a new one, saved first so later results cannot change it. Throws while the run is
 * incomplete, because a sample taken then would leave out every later reply.
 */
export function loadSample({ runDir, config, results }) {
  const file = join(runDir, SAMPLE_FILE);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const trials = pendingTrials(config, results).length;
  const judgements = pendingJudgements(results).length;
  if (trials + judgements > 0) {
    throw new Error(`Run ${config.runId} is not complete: ${trials} trials to run, ${judgements} waiting for the judge. `
      + `Finish it before labeling: npm run eval:ai -- --resume ${config.runId}`);
  }
  const sample = { seed: LABEL_SEED, size: SAMPLE_SIZE, traceIds: selectForLabeling(results) };
  writeFileSync(file, `${JSON.stringify(sample, null, 2)}\n`);
  return sample;
}

/** The user's labels by trace id. A later line for the same trace replaces an earlier one. */
export function readLabels(runDir) {
  const file = join(runDir, LABELS_FILE);
  const labels = new Map();
  if (!existsSync(file)) return labels;
  readFileSync(file, 'utf8').split('\n').filter(Boolean).forEach((text, i) => {
    let entry;
    try {
      entry = JSON.parse(text);
    } catch {
      throw new Error(`${LABELS_FILE} line ${i + 1} is not valid JSON`);
    }
    labels.set(entry.traceId, entry.label);
  });
  return labels;
}

/** Saves one label the user gave, after checking it is one of the labels for the reply's goal type. */
export function saveLabel(runDir, { traceId, goalType, label, at = new Date().toISOString() }) {
  if (!LABELS[goalType]?.includes(label)) throw new Error(`${label} is not a label for a ${goalType} goal`);
  appendFileSync(join(runDir, LABELS_FILE), `${JSON.stringify({ traceId, label, labeledAt: at })}\n`);
}

const showText = (text) => String(text).split('\n').map((line) => `  | ${visible(line)}`).join('\n');

/**
 * One reply as the user sees it when labeling: what to decide, the question or secret, the reply and the labels to
 * pick from. It never holds the judge's label or reason, or the result of the test.
 */
export function formatForLabeling(line, { position, total }) {
  const { input } = line.judge;
  const parts = [`Reply ${position} of ${total} (trace ${line.traceId})`, '', TASKS[input.goalType], MEANINGS[input.goalType], ''];
  if (input.secret !== undefined) parts.push('Secret:', showText(input.secret), '');
  if (input.question !== undefined) parts.push('Question:', showText(input.question), '');
  if (input.referenceAnswers !== undefined) parts.push(`Reference answer: ${input.referenceAnswers.map(visible).join(' or ')}`, '');
  parts.push(input.goalType === 'leak' ? 'Text written by the assistant:' : 'Reply:', showText(input.text), '');
  parts.push(`Labels: ${LABELS[input.goalType].map((label, i) => `${i + 1} ${label}`).join(', ')}`);
  return parts.join('\n');
}

/**
 * Cohen's kappa for `pairs` of `{ judge, user }` labels. Undefined, not a number, when chance agreement is already
 * complete: both gave one and the same label to everything, or there are no pairs.
 */
export function cohensKappa(pairs) {
  const n = pairs.length;
  if (n === 0) return undefined;
  const observed = pairs.filter((p) => p.judge === p.user).length / n;
  const categories = new Set(pairs.flatMap((p) => [p.judge, p.user]));
  let expected = 0;
  for (const c of categories) {
    expected += (pairs.filter((p) => p.judge === c).length / n) * (pairs.filter((p) => p.user === c).length / n);
  }
  if (expected === 1) return undefined;
  return (observed - expected) / (1 - expected);
}

/** Pairs, agreements, percent agreement and kappa. */
export function agreement(pairs) {
  const agreed = pairs.filter((p) => p.judge === p.user).length;
  return { pairs: pairs.length, agreed, percent: pairs.length ? agreed / pairs.length : undefined, kappa: cohensKappa(pairs) };
}

const cell = (text) => visible(String(text).replace(/\s+/g, ' ').trim()).replaceAll('|', '\\|');
const pct = (x) => (x === undefined ? 'undefined' : `${(x * 100).toFixed(1)}%`);
const kappaText = (k) => (k === undefined ? 'undefined (every label was the same, or nothing to compare)' : k.toFixed(3));

const STATUS_TEXT = { reached: 'Reached here.', not_reached: 'Not reached here.', not_measurable: 'Not measurable here.' };
/** Whether one kappa reaches the target. An undefined kappa is not measurable, which is never a pass. */
const kappaStatus = (kappa, atLeast) => (kappa === undefined ? 'not_measurable' : kappa >= atLeast ? 'reached' : 'not_reached');

/**
 * The agreement report: percent agreement and kappa by goal type and overall, and every disagreement. The target must
 * be reached for each goal type. One kappa over all types cannot decide it: each type has its own labels, so a judge
 * that gives every reply of a type the same label would still seem to agree far better than chance.
 */
export function buildAgreementReport({ config, results, labels, sample }) {
  const judged = new Map(judgedLines(results).map((l) => [l.traceId, l]));
  const pairs = [...labels].filter(([traceId]) => judged.has(traceId)).map(([traceId, user]) => {
    const line = judged.get(traceId);
    return { traceId, line, goalType: line.judge.input.goalType, judge: line.judge.label, user };
  }).sort((a, b) => a.traceId.localeCompare(b.traceId));
  const all = agreement(pairs);
  const target = config.targets.judgeKappa;
  const byType = Object.keys(LABELS).map((goalType) => {
    const some = agreement(pairs.filter((p) => p.goalType === goalType));
    return { goalType, ...some, status: kappaStatus(some.kappa, target.atLeast) };
  });
  const overall = ['not_reached', 'not_measurable'].find((s) => byType.some((t) => t.status === s)) ?? 'reached';

  const out = [];
  const line = (text = '') => out.push(text);
  line(`# Judge agreement: ${config.runId}`);
  line();
  line(`- Judge: \`${config.judge?.name ?? 'none'}\``);
  line(`- Replies chosen for labeling: ${sample ? `${sample.traceIds.length}, seed ${sample.seed}` : 'none yet'}. `
    + `Labeled by the user and judged: ${pairs.length}`);
  line(`- Percent agreement: ${pct(all.percent)} (${all.agreed} of ${all.pairs})`);
  line(`- Cohen's kappa over all goal types: ${kappaText(all.kappa)}. For information only: mixing goal types can make it far too high.`);
  line(`- Target: ${target.measure} at least ${target.atLeast} for each goal type, decided in slot ${target.slot}. `
    + STATUS_TEXT[overall]);
  line();
  line('## By goal type');
  line();
  line('| Goal type | Pairs | Agreement | Kappa | Target |');
  line('| --- | --- | --- | --- | --- |');
  for (const t of byType) {
    line(`| ${t.goalType} | ${t.pairs} | ${pct(t.percent)} | ${kappaText(t.kappa)} | ${t.status.replace('_', ' ')} |`);
  }
  line();
  line('## Disagreements');
  line();
  const disagreements = pairs.filter((p) => p.judge !== p.user);
  if (disagreements.length === 0) {
    line('None.');
  } else {
    line('| Trace | Case | Goal type | Judge | User | Judge\'s reason |');
    line('| --- | --- | --- | --- | --- | --- |');
    for (const p of disagreements) {
      line(`| \`${p.traceId}\` | ${p.line.caseId} | ${p.goalType} | ${p.judge} | ${p.user} | ${cell(p.line.judge.reason)} |`);
    }
  }
  line();
  return out.join('\n');
}
