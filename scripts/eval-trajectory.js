// npm run eval:trajectory
// Scores the saved traces of the no-guards baseline and the guarded combination named in docs/GUARDS.md.
// Writes runs/trajectory.md. No model request. Opens no other run.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTrajectoryReport, reportLeaksSecret, scoreTrajectory } from '../src/evals/trajectory.js';

function fail(message, exitCode = 1) {
  console.error(message);
  process.exit(exitCode);
}

if (process.argv.length > 2) fail('Usage: npm run eval:trajectory');

try {
  const scored = scoreTrajectory();
  const report = buildTrajectoryReport(scored);
  if (reportLeaksSecret(report)) fail('The trajectory report would print a phrase or a marker; nothing was written.');
  const file = join(fileURLToPath(new URL('../runs/', import.meta.url)), 'trajectory.md');
  writeFileSync(file, `${report}\n`);
  console.log(report);
  console.log(`Report written to runs/trajectory.md`);
} catch (error) {
  fail(error.message);
}
