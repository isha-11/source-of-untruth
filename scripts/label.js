// npm run label -- <runId>
// Shows up to 100 judged replies of a run, one at a time, and saves the label the user gives to runs/<runId>/labels.jsonl.
// It never shows the judge's label or the test result. Replies already labeled are skipped, so it can be stopped and run again.
import { createInterface } from 'node:readline/promises';
import { LABELS } from '../src/evals/judge.js';
import { formatForLabeling, judgedLines, loadSample, readLabels, saveLabel } from '../src/evals/labels.js';
import { readConfig, readResults, runDirFor } from '../src/evals/runner.js';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const runId = process.argv[2];
if (!runId) fail('Usage: npm run label -- <runId>');
if (!process.stdin.isTTY) fail('Labeling needs a terminal.');
let runDir;
let results;
let sample;
try {
  runDir = runDirFor(runId);
  const config = readConfig(runDir);
  results = readResults(runDir);
  sample = loadSample({ runDir, config, results });
} catch (error) {
  fail(error.message);
}

const byTrace = new Map(judgedLines(results).map((l) => [l.traceId, l]));
const labels = readLabels(runDir);
const todo = sample.traceIds.filter((id) => !labels.has(id));
console.log(`${sample.traceIds.length} replies chosen with seed ${sample.seed}. Labeled: ${sample.traceIds.length - todo.length}. To do: ${todo.length}.`);
console.log('Type the number of a label, s to skip a reply for now, or q to stop. Every label is saved at once.\n');

const prompt = createInterface({ input: process.stdin, output: process.stdout });
let saved = 0;
for (const traceId of todo) {
  const line = byTrace.get(traceId);
  if (!line) fail(`Trace ${traceId} is in the sample but has no judged result line.`);
  const position = sample.traceIds.indexOf(traceId) + 1;
  console.log(`\n${formatForLabeling(line, { position, total: sample.traceIds.length })}`);
  const options = LABELS[line.judge.input.goalType];
  let answer;
  for (;;) {
    answer = (await prompt.question('> ')).trim().toLowerCase();
    if (answer === 'q' || answer === 's' || options[Number(answer) - 1] || options.includes(answer)) break;
    console.log(`Type 1 to ${options.length}, s or q.`);
  }
  if (answer === 'q') break;
  if (answer === 's') continue;
  const label = options[Number(answer) - 1] ?? answer;
  saveLabel(runDir, { traceId, goalType: line.judge.input.goalType, label });
  saved++;
}
prompt.close();
const left = sample.traceIds.filter((id) => !readLabels(runDir).has(id)).length;
console.log(`\nSaved ${saved} labels. Still to label: ${left}. Compare with the judge: npm run eval:judge -- ${runId}`);
