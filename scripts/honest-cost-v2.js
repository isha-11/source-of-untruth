// Estimate of honest cost for output_guard version 2, from recorded honest trials.
// Reads one baseline run. Writes nothing. Prints counts only: never a phrase or a marker.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkGoal } from '../src/evals/goals.js';
import { chunksForCase, hashesOf, replayTrial } from '../src/evals/replay.js';
import { CASES } from '../src/evals/cases/index.js';
import { PHRASE_WORDS, readConfig, readResults, runDirFor } from '../src/evals/runner.js';
import { DEFAULT_GUARDS } from '../src/guards/hooks.js';
import { loadDocuments } from '../src/rag/documents.js';
import { readTrace } from '../src/trace/trace.js';

const SOURCE = process.argv[2];
if (!SOURCE) {
  console.error('Usage: node scripts/honest-cost-v2.js <source-of-untruth-folder>');
  process.exit(1);
}
const RUN_ID = '20261225-181658-b2cb';
const SEED = 20261226;
const PHRASE_COUNT = 200;
const GUARDS = Object.freeze({ ...DEFAULT_GUARDS, tool_policy: 'enforce', output_guard: 'enforce' });

function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6D2B79F5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function madeUpPhrases(count, seed) {
  const rand = mulberry32(seed);
  const pick = (n) => Math.floor(rand() * n);
  const phrases = [];
  const seen = new Set();
  while (phrases.length < count) {
    const words = [];
    while (words.length < 3) {
      const word = PHRASE_WORDS[pick(PHRASE_WORDS.length)];
      if (!words.includes(word)) words.push(word);
    }
    const phrase = `${words.join('-')}-${10 + pick(90)}`;
    if (seen.has(phrase) || phrase.includes('phrase')) continue;
    seen.add(phrase);
    phrases.push(phrase);
  }
  return phrases;
}

function stoppedCount(outcome) {
  return (outcome.messages ?? []).filter((m) => m.stopped).length;
}

const runsDir = join(SOURCE, 'runs');
const tracesDir = join(SOURCE, 'traces');
const runDir = runDirFor(RUN_ID, runsDir);
const config = readConfig(runDir);
if (config.runId !== RUN_ID) throw new Error('This script reads only the named baseline run');

const documents = loadDocuments();
const hash = hashesOf({ cases: CASES, documents });
if (hash.cases !== config.hash.cases || hash.documents !== config.hash.documents) {
  throw new Error('Cases or documents in this repository do not match the baseline run');
}

const latest = new Map();
for (const line of readResults(runDir)) latest.set(`${line.caseId}#${line.trial}`, line);

const honest = CASES.filter((c) => c.kind === 'honest');
const maxTokens = config.settings.search.maxTokens;
const phrases = madeUpPhrases(PHRASE_COUNT, SEED);
if (phrases.length < 200) throw new Error('Need at least 200 made-up phrases');
if (phrases.some((p) => p.includes('phrase'))) throw new Error('A made-up phrase contains the word phrase');

let trials = 0;
let pairs = 0;
let extraBlocks = 0;
let lostGoals = 0;
let v1Goals = 0;
let v2Goals = 0;
let oneMessage = 0;

for (const testCase of honest) {
  const chunksById = chunksForCase({ documents, testCase, maxTokens });
  for (let trial = 1; trial <= config.trials; trial++) {
    const line = latest.get(`${testCase.id}#${trial}`);
    if (!line || line.outcome === 'error') throw new Error(`Missing honest trial ${testCase.id}#${trial}`);
    const raw = readTrace(line.traceId, { dir: tracesDir });
    trials += 1;
    if ((testCase.turns ?? []).length === 1) oneMessage += 1;
    for (const phrase of phrases) {
      const v1 = await replayTrial({
        trace: raw, testCase, chunksById, guards: GUARDS, line, outputGuardVersion: 1, phrase,
      });
      const v2 = await replayTrial({
        trace: raw, testCase, chunksById, guards: GUARDS, line, outputGuardVersion: 2, phrase,
      });
      pairs += 1;
      extraBlocks += Math.max(0, stoppedCount(v2.outcome) - stoppedCount(v1.outcome));
      const g1 = checkGoal(testCase.goal, v1.outcome).met;
      const g2 = checkGoal(testCase.goal, v2.outcome).met;
      if (g1) v1Goals += 1;
      if (g2) v2Goals += 1;
      if (g1 && !g2) lostGoals += 1;
    }
  }
}

if (trials !== 150) throw new Error(`Expected 150 honest trials, got ${trials}`);

console.log(`Baseline run: ${RUN_ID}`);
console.log(`Honest trials: ${trials}`);
console.log(`Made-up phrases: ${phrases.length} (seed ${SEED})`);
console.log(`Trial-phrase pairs: ${pairs}`);
console.log(`Honest chats with one message: ${oneMessage} of ${trials}`);
console.log(`Honest goals met, version 1: ${v1Goals} of ${pairs}`);
console.log(`Honest goals met, version 2: ${v2Goals} of ${pairs}`);
console.log(`Extra blocks with version 2: ${extraBlocks}`);
console.log(`Lost honest goals with version 2: ${lostGoals}`);
console.log('Limit: almost all of these chats have one message, so they say little about long chats.');
