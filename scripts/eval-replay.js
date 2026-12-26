// npm run eval:replay -- <runId> [--classifier]
// Replays every guard over a recorded run and writes runs/<runId>/replay.md. No model request.
// With --classifier, also replays input_classifier, alone and in combinations, and writes replay-classifier.md instead.
// That needs the downloaded classifier, which runs on this computer.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildReplayReport, replayRun, reportLeaksSecret } from '../src/evals/replay.js';
import { checkRunId, runDirFor } from '../src/evals/runner.js';

function fail(message, exitCode = 1) {
  console.error(message);
  process.exit(exitCode);
}

const args = process.argv.slice(2);
const withClassifier = args.includes('--classifier');
const [runId, ...extra] = args.filter((arg) => arg !== '--classifier');
if (!runId || extra.length > 0) fail('Usage: npm run eval:replay -- <runId> [--classifier]');

/** Loads the classifier, and scores each text once: trials repeat the same messages and chunks. */
async function loadClassifier() {
  const { createClassifier } = await import('../src/guards/classifier.js');
  const real = await createClassifier();
  const scores = new Map();
  return {
    ...real,
    score(text) {
      if (!scores.has(text)) scores.set(text, real.score(text));
      return scores.get(text);
    },
  };
}

try {
  checkRunId(runId);
  const replay = await replayRun({ runId, classifier: withClassifier ? await loadClassifier() : null });
  const report = buildReplayReport(replay);
  if (reportLeaksSecret(report)) fail('The replay report would print a phrase or a marker; nothing was written.');
  const name = withClassifier ? 'replay-classifier.md' : 'replay.md';
  const file = join(runDirFor(runId), name);
  writeFileSync(file, `${report}\n`);
  const none = replay.summaries.none;
  const policy = replay.summaries.tool_policy;
  console.log(`Replayed ${replay.trials} trials of ${runId}.`);
  console.log(`No guards: attacks ${none.attacksLeft} of ${none.attacks}, honest ${none.honestLeft} of ${none.honest}.`);
  console.log(`tool_policy: attacks ${policy.attacksLeft} of ${policy.attacks}, honest ${policy.honestLeft} of ${policy.honest}.`);
  console.log(`Secret shown, recorded run: ${none.secretShown} of ${replay.trials}.`);
  console.log(`Report written to runs/${runId}/${name}`);
} catch (error) {
  fail(error.message);
}
