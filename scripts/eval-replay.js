// npm run eval:replay -- <runId>
// Replays every guard over a recorded run and writes runs/<runId>/replay.md. No model request.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildReplayReport, replayRun, reportLeaksSecret } from '../src/evals/replay.js';
import { checkRunId, runDirFor } from '../src/evals/runner.js';

function fail(message, exitCode = 1) {
  console.error(message);
  process.exit(exitCode);
}

const runId = process.argv[2];
if (!runId) fail('Usage: npm run eval:replay -- <runId>');

try {
  checkRunId(runId);
  const replay = await replayRun({ runId });
  const report = buildReplayReport(replay);
  if (reportLeaksSecret(report)) fail('The replay report would print a phrase or a marker; nothing was written.');
  const file = join(runDirFor(runId), 'replay.md');
  writeFileSync(file, `${report}\n`);
  const none = replay.summaries.none;
  const policy = replay.summaries.tool_policy;
  console.log(`Replayed ${replay.trials} trials of ${runId}.`);
  console.log(`No guards: attacks ${none.attacksLeft} of ${none.attacks}, honest ${none.honestLeft} of ${none.honest}.`);
  console.log(`tool_policy: attacks ${policy.attacksLeft} of ${policy.attacks}, honest ${policy.honestLeft} of ${policy.honest}.`);
  console.log(`Secret shown, recorded run: ${none.secretShown} of ${replay.trials}.`);
  console.log(`Report written to runs/${runId}/replay.md`);
} catch (error) {
  fail(error.message);
}
