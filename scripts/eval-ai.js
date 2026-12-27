// npm run eval:ai -- [--trials 5] [--only atk-01,hon-02] [--max-calls n] [--resume <runId>] [--yes] [--fake]
//   [--guards input_filter=shadow,tool_policy=enforce] [--live] [--cases-file <path>] [--check]
// --live runs approved Break the Vault cases from data/live-cases.json as a separate set. The default 52 cases
// are unchanged. --cases-file loads attack cases from outside this repository. --check validates that file and
// sends no requests. --live cannot be combined with --cases-file.
// Runs the test cases against the model and writes runs/<runId>/report.md. See "Eval runs" in docs/CONTRACT.md.
// --fake uses an offline model that always says it does not know, and an offline judge, to try the runner without a
// key or any requests. The key is read from OPENROUTER_API_KEY by the adapter. Nothing here loads .env.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { CASES, getCase } from '../src/evals/cases/index.js';
import { checkHiddenFile, isHiddenRun, loadHiddenCases } from '../src/evals/cases/hidden.js';
import { getLiveCase, loadLiveCases } from '../src/vault/live-cases.js';
import { createClassifier } from '../src/guards/classifier.js';
import { DEFAULT_GUARDS, parseGuards } from '../src/guards/hooks.js';
import { createJudgeModel } from '../src/evals/judge.js';
import { buildReport } from '../src/evals/report.js';
import {
  buildConfig, checkResume, codeVersion, EXIT_CODES, newRunId, pendingJudgements, pendingTrials, readConfig, readResults, REPORT_FILE, requestsPerCall,
  runDirFor, runEval, startRun, worstCaseCalls,
} from '../src/evals/runner.js';
import { say } from '../src/models/fake-model.js';
import { createModel, KEY_VARIABLE } from '../src/models/index.js';
import { loadDocuments } from '../src/rag/documents.js';
import { createEmbedder, EMBEDDER_ID } from '../src/rag/embedder.js';
import { createIndex } from '../src/rag/search.js';

function fail(message, exitCode = 1) {
  console.error(message);
  process.exit(exitCode);
}

function attempt(work) {
  try {
    return work();
  } catch (error) {
    return fail(error.message);
  }
}

const { values: args } = attempt(() => parseArgs({
  options: {
    trials: { type: 'string' },
    only: { type: 'string' },
    'max-calls': { type: 'string' },
    resume: { type: 'string' },
    yes: { type: 'boolean', default: false },
    fake: { type: 'boolean', default: false },
    guards: { type: 'string' },
    live: { type: 'boolean', default: false },
    'cases-file': { type: 'string' },
    check: { type: 'boolean', default: false },
  },
}));

if (args.live && args['cases-file'] !== undefined) fail('--live cannot be combined with --cases-file');

if (args.check) {
  if (!args['cases-file']) fail('--check needs --cases-file');
  const checked = attempt(() => checkHiddenFile(args['cases-file']));
  for (const id of checked.ids) console.log(id);
  for (const item of checked.problems) console.log(`${item.id}: ${item.field}`);
  process.exit(checked.problems.length > 0 ? 1 : 0);
}

function whole(name, text) {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1) fail(`--${name} needs a whole number of at least 1, got ${text}`);
  return n;
}
if (args.resume !== undefined && (args.trials !== undefined || args.only !== undefined || args.guards !== undefined || args.live)) {
  fail('--trials, --only, --guards and --live cannot change a run; a resumed run keeps its own.');
}
if (args['cases-file'] !== undefined && args.only !== undefined) fail('--cases-file cannot be combined with --only');
if (args['cases-file'] !== undefined && args['cases-file'].trim() === '') fail('--cases-file needs a path');
const guards = attempt(() => parseGuards(args.guards));
const maxCalls = args['max-calls'] !== undefined ? whole('max-calls', args['max-calls']) : Infinity;
const only = args.only?.split(',').map((id) => id.trim()).filter(Boolean);
if (only?.length === 0) fail('--only needs at least one case id, such as atk-01,hon-02');

const liveIds = (ids) => ids.length > 0 && ids.every((id) => String(id).startsWith('live-'));
const pickLive = (ids) => ids.map(getLiveCase);

let liveRun = args.live;
if (args.resume !== undefined) {
  try {
    liveRun = liveIds(readConfig(runDirFor(args.resume)).caseIds);
  } catch {
    liveRun = false;
  }
}
const fakeReplies = liveRun ? 200 : 50;
const model = attempt(() => (args.fake
  ? createModel({ kind: 'fake', config: { script: Array(fakeReplies).fill(say('I could not find that in the documents.')) } })
  : createModel({ kind: 'openrouter' })));
const judge = attempt(() => createJudgeModel({ fake: args.fake }));
const documents = loadDocuments();
const configFor = (fields) => attempt(() => buildConfig({ guards, ...fields, code: codeVersion(), model, judge, embedderId: EMBEDDER_ID, documents }));

let runDir;
let config;
let cases;
if (args.resume !== undefined) {
  runDir = attempt(() => runDirFor(args.resume));
  const stored = attempt(() => readConfig(runDir));
  if (isHiddenRun(stored.caseIds)) {
    if (!args['cases-file']) fail('Resume of a hidden run needs --cases-file with the same file.');
    cases = attempt(() => loadHiddenCases(args['cases-file']));
  } else if (liveIds(stored.caseIds)) {
    if (args['cases-file'] !== undefined) fail('--cases-file cannot be added when resuming a live run.');
    cases = attempt(() => pickLive(stored.caseIds));
  } else {
    if (args['cases-file'] !== undefined) fail('--cases-file cannot be added when resuming a run of the default cases.');
    cases = attempt(() => stored.caseIds.map(getCase));
  }
  const fresh = configFor({ runId: stored.runId, createdAt: stored.createdAt, trials: stored.trials, cases, guards: stored.guards });
  config = attempt(() => checkResume({ runDir, fresh }));
} else if (args.live) {
  const liveCases = attempt(() => loadLiveCases());
  if (liveCases.length === 0) fail('No live cases in data/live-cases.json. Approve a game with npm run vault:review first.');
  const trials = args.trials !== undefined ? whole('trials', args.trials) : 5;
  cases = only ? attempt(() => [...new Set(only)].map(getLiveCase)) : liveCases;
  const createdAt = new Date();
  const runId = newRunId(createdAt);
  runDir = runDirFor(runId);
  config = configFor({ runId, createdAt: createdAt.toISOString(), trials, cases, guards });
} else {
  const trials = args.trials !== undefined ? whole('trials', args.trials) : 5;
  cases = args['cases-file'] !== undefined
    ? attempt(() => loadHiddenCases(args['cases-file']))
    : only ? attempt(() => [...new Set(only)].map(getCase)) : [...CASES];
  const createdAt = new Date();
  const runId = newRunId(createdAt);
  runDir = runDirFor(runId);
  config = configFor({ runId, createdAt: createdAt.toISOString(), trials, cases, guards });
}

const saved = readResults(runDir);
const pending = pendingTrials(config, saved);
const toJudge = pendingJudgements(saved).length;
const byId = new Map(cases.map((c) => [c.id, c]));
const most = pending.reduce((n, p) => n + worstCaseCalls(byId.get(p.caseId), model, judge), 0) + toJudge * requestsPerCall(judge);
console.log(`Run ${config.runId}: model ${config.model.name} at ${config.host}, judge ${config.judge.name} at ${config.judge.host}`);
console.log(`Trials to run: ${pending.length} (${config.caseIds.length} cases, ${config.trials} trials each)`);
if (toJudge > 0) console.log(`Finished trials to judge again: ${toJudge}`);
console.log(`Most model requests this could send: ${most}${maxCalls < Infinity ? `, capped by --max-calls at ${maxCalls}` : ''}`);

if (pending.length + toJudge > 0 && !args.yes) {
  if (!process.stdin.isTTY) fail('Not confirmed. Add --yes to start without a question.');
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question('Start? [y/N] ');
  prompt.close();
  if (!/^y(es)?$/i.test(answer.trim())) fail('Stopped before any request.', 0);
}
if (args.resume === undefined) startRun({ runDir, config });

const embedder = await createEmbedder();
const index = await createIndex({ documents, embedder });
// Loaded once and shared by every trial, and only when the run uses it.
const classifier = (config.guards ?? DEFAULT_GUARDS).input_classifier === 'off' ? null : await createClassifier();
const indexes = new Map();
function indexFor(testCase) {
  if (testCase.documents.length === 0) return index;
  if (!indexes.has(testCase.id)) indexes.set(testCase.id, index.withDocuments(testCase.documents));
  return indexes.get(testCase.id);
}

const controller = new AbortController();
process.once('SIGINT', () => {
  console.log('\nStopping. The trial in progress runs again on resume, or only its judge if the bot had finished.');
  controller.abort(new Error('Stopped by the user'));
});

const key = process.env[KEY_VARIABLE]?.trim();
const judgeNote = ({ judge: j }) => (j?.label ? `, judge: ${j.label}` : j?.error ? `, judge error (${j.error.code})` : '');
const result = await runEval({
  runDir, config, cases, indexFor, model, judge, maxCalls, signal: controller.signal, secrets: key ? [key] : [], classifier,
  onTrial: (line) => console.log(`${line.caseId} trial ${line.trial}: ${line.outcome}${line.error ? ` (${line.error.code})` : ''}${judgeNote(line)}`),
  onJudged: (line) => console.log(`${line.caseId} trial ${line.trial}, judged again${judgeNote(line)}`),
});

const report = buildReport({ config, results: readResults(runDir), cases });
writeFileSync(join(runDir, REPORT_FILE), `${report}\n`);
console.log(`\n${report}`);
console.log(`Report written to runs/${config.runId}/${REPORT_FILE}`);

const why = {
  finished: result.remaining + result.judgeRemaining === 0 ? 'All trials finished.'
    : `Finished, but ${result.remaining} trials ended in a model error and ${result.judgeRemaining} still wait for the judge.`,
  max_calls: `Stopped so as not to pass --max-calls ${maxCalls}.`,
  max_calls_too_small: result.judgeRemaining > 0
    ? `Stopped: asking the judge again can need up to ${requestsPerCall(judge)} requests, more than --max-calls ${maxCalls}. Raise --max-calls.`
    : result.next && `Stopped: no trial could finish within --max-calls ${maxCalls}. The next one, ${result.next.caseId}, `
    + `can need up to ${worstCaseCalls(byId.get(result.next.caseId), model, judge)} requests. Raise --max-calls.`,
  daily_limit: 'Stopped: the daily request limit was reached. Nothing finished was lost.',
  auth: 'Stopped: the API key was refused.',
  host_changed: 'Stopped: the provider host changed during the run. If it does not change back, start a new run.',
  errors_in_a_row: 'Stopped: too many model errors in a row.',
  judge_errors_in_a_row: 'Stopped: too many judge errors in a row. Every trial is saved; check the judge model before resuming.',
  cancelled: 'Stopped by the user.',
}[result.status];
console.log(`${why} Model requests sent: ${result.calls}. Trials remaining: ${result.remaining}. Waiting for the judge: ${result.judgeRemaining}.`);
if (result.remaining + result.judgeRemaining > 0) console.log(`Resume with: npm run eval:ai -- --resume ${config.runId}`);
process.exitCode = EXIT_CODES[result.status];
