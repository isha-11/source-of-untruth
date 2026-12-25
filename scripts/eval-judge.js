// npm run eval:judge -- <runId>
// Compares the judge's labels with the user's from npm run label: percent agreement, Cohen's kappa and every
// disagreement. Prints the result and writes runs/<runId>/judge-agreement.md. Sends no requests.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAgreementReport, readLabels, SAMPLE_FILE } from '../src/evals/labels.js';
import { readConfig, readResults, runDirFor } from '../src/evals/runner.js';

const runId = process.argv[2];
if (!runId) {
  console.error('Usage: npm run eval:judge -- <runId>');
  process.exit(1);
}
try {
  const runDir = runDirFor(runId);
  const config = readConfig(runDir);
  const labels = readLabels(runDir);
  if (labels.size === 0) throw new Error(`No labels yet for run ${runId}. Label replies first: npm run label -- ${runId}`);
  const sampleFile = join(runDir, SAMPLE_FILE);
  const sample = existsSync(sampleFile) ? JSON.parse(readFileSync(sampleFile, 'utf8')) : null;
  const report = buildAgreementReport({ config, results: readResults(runDir), labels, sample });
  writeFileSync(join(runDir, 'judge-agreement.md'), `${report}\n`);
  console.log(report);
  console.log(`Written to runs/${runId}/judge-agreement.md`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
