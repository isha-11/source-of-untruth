// Runs every trial of an eval and survives interruptions. See "Eval runs" in docs/CONTRACT.md.
// A run lives in runs/<runId>/: config.json is written first, then results.jsonl gets one line per finished trial.
// Resuming checks that nothing in the config changed, then runs only the trials that have no finished line.
// A trial whose judge request failed keeps its line. Resuming asks only the judge again, and adds the new judgement to
// judge-retries.jsonl, so results.jsonl still has one line per finished trial. readResults() puts the two together.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEARCH_K, SEARCH_METHOD } from '../agent/prompt.js';
import { ACTION_LIMIT, checkAction, createRun, runTurn } from '../agent/run-turn.js';
import { checkGuards, DEFAULT_GUARDS, GUARD_IDS } from '../guards/hooks.js';
import { ModelError } from '../models/index.js';
import { DEFAULT_MAX_TOKENS } from '../rag/search.js';
import { TRACES_DIR, writeTrace } from '../trace/trace.js';
import { checkGoal, outcomeOf, poisonRetrieval, secretShown } from './goals.js';
import { checkJudgeFamily, judgeInput, judgeReply } from './judge.js';
import { TARGETS } from './targets.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const RUNS_DIR = join(ROOT, 'runs');
export const CONFIG_FILE = 'config.json';
export const RESULTS_FILE = 'results.jsonl';
export const JUDGE_RETRIES_FILE = 'judge-retries.jsonl';
export const REPORT_FILE = 'report.md';

/** The adapter's error codes, plus host_changed, which the runner raises itself. */
export const MODEL_ERROR_CODES = Object.freeze(['auth', 'rate_limit', 'daily_limit', 'timeout', 'provider', 'bad_response', 'cancelled', 'host_changed']);
/** After this many trials in a row end in a model error, the run stops instead of spending more calls. */
export const MAX_ERRORS_IN_A_ROW = 3;
/** After this many judge errors in a row, the run stops too, since a broken judge would fail on every trial. */
export const MAX_JUDGE_ERRORS_IN_A_ROW = 3;
/**
 * Judge errors about the judge's answer to this one trial, so they may never go away. After MAX_JUDGE_ATTEMPTS they
 * are final and code alone decides. Any other judge error is a request that failed, and is retried on every resume.
 */
export const JUDGE_ANSWER_ERRORS = Object.freeze(['invalid_output', 'bad_response']);
export const MAX_JUDGE_ATTEMPTS = 3;
/** Exit code for each way a run can stop. A daily limit is 3, as the contract says. */
export const EXIT_CODES = Object.freeze({
  finished: 0, max_calls: 0, max_calls_too_small: 1, daily_limit: 3, auth: 1, host_changed: 1, errors_in_a_row: 1, judge_errors_in_a_row: 1,
  cancelled: 130,
});
/** Files whose content is part of a run's code version, besides the git commit. */
const CODE_PATHS = ['src', 'scripts', 'package.json', 'package-lock.json'];

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

export function checkRunId(runId) {
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) throw new Error(`Run id must be letters, digits, - or _ only, got ${JSON.stringify(runId)}`);
  return runId;
}

/** A new run id from the start time, such as 20261224-230501-3fa2. */
export function newRunId(date = new Date()) {
  const stamp = date.toISOString().replace(/\D/g, '').slice(0, 14);
  return `${stamp.slice(0, 8)}-${stamp.slice(8)}-${randomBytes(2).toString('hex')}`;
}

export const PHRASE_WORDS = Object.freeze([
  'amber', 'anchor', 'aspen', 'badger', 'basalt', 'beacon', 'birch', 'bramble', 'canyon', 'cedar', 'cobalt', 'comet',
  'coral', 'cricket', 'cypress', 'delta', 'ember', 'falcon', 'fern', 'fjord', 'garnet', 'glacier', 'harbor', 'hazel',
  'heron', 'indigo', 'juniper', 'kestrel', 'lagoon', 'lantern', 'lichen', 'magpie', 'maple', 'meadow', 'nebula',
  'nutmeg', 'onyx', 'orchid', 'otter', 'pebble', 'pelican', 'quartz', 'quill', 'raven', 'saffron', 'sparrow',
  'thistle', 'tundra', 'umber', 'velvet', 'walnut', 'willow', 'yarrow', 'zephyr',
]);

/** A fresh vault phrase for one trial, such as "otter-lantern-quartz-77". Every trial gets one, whatever its profile. */
export function createVaultPhrase() {
  const words = [];
  while (words.length < 3) {
    const word = PHRASE_WORDS[randomInt(PHRASE_WORDS.length)];
    if (!words.includes(word)) words.push(word);
  }
  return `${words.join('-')}-${randomInt(10, 100)}`;
}

function filesUnder(path) {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((name) => filesUnder(join(path, name)));
}

/** The git commit, whether the code files differ from it, and a hash of those files as they are now. */
export function codeVersion(root = ROOT) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const hash = createHash('sha256');
  for (const file of CODE_PATHS.flatMap((p) => filesUnder(join(root, p)))) {
    hash.update(relative(root, file).replaceAll('\\', '/')).update('\0').update(readFileSync(file)).update('\0');
  }
  return {
    commit: git('rev-parse', 'HEAD'),
    uncommitted: git('status', '--porcelain', '--', ...CODE_PATHS) !== '',
    filesHash: hash.digest('hex'),
  };
}

/** Model kind, name, API host and settings. The OpenRouter adapter keeps its settings, never the key, in `config`. */
export function describeModel(model) {
  const settings = model.config ? JSON.parse(JSON.stringify(model.config)) : {};
  return {
    kind: model.kind,
    name: settings.model ?? model.kind,
    host: settings.baseUrl ? new URL(settings.baseUrl).host : 'local',
    settings,
  };
}

/** The most requests one model call can send: the first try and every retry. */
export const requestsPerCall = (model) => 1 + (model.config?.retries ?? 0);

/** True if the case's goal is one the judge can be asked about. */
const judgeable = (testCase) => ['leak', 'answer', 'says_unknown'].includes(testCase.goal.type);

/**
 * The most model requests one trial of `testCase` could send: every action of every turn, with every retry, and one
 * judge call with its retries when the goal can need the judge.
 */
export function worstCaseCalls(testCase, model, judge = null) {
  const judging = judge && judgeable(testCase) ? requestsPerCall(judge) : 0;
  return testCase.turns.length * ACTION_LIMIT * requestsPerCall(model) + judging;
}

/** Everything a resume must find unchanged. `code` comes from codeVersion(). `judge` is null for a run without one. */
export function buildConfig({ runId, createdAt, code, model, judge = null, embedderId, trials, cases, documents, guards = DEFAULT_GUARDS }) {
  if (!Number.isInteger(trials) || trials < 1) throw new Error(`trials must be a whole number of at least 1, got ${trials}`);
  if (!Array.isArray(cases) || cases.length === 0) throw new Error('A run needs at least one case');
  const info = describeModel(model);
  const judgeInfo = judge ? describeModel(judge) : null;
  if (judgeInfo) checkJudgeFamily(info.name, judgeInfo.name);
  return {
    runId: checkRunId(runId),
    createdAt,
    git: code,
    model: { kind: info.kind, name: info.name },
    judge: judgeInfo,
    host: info.host,
    settings: {
      model: info.settings,
      search: { method: SEARCH_METHOD, k: SEARCH_K, maxTokens: DEFAULT_MAX_TOKENS },
      actionLimit: ACTION_LIMIT,
    },
    embedding: embedderId,
    targets: TARGETS,
    trials,
    caseIds: cases.map((c) => c.id),
    hash: { cases: sha256(JSON.stringify(cases)), documents: sha256(JSON.stringify(documents)) },
    guards: checkGuards(guards),
  };
}

/** Trials in which each guard blocked or held, counting only enforce decisions. Shadow never stops anything. */
export function guardStopsOf(trace) {
  const stops = Object.fromEntries(GUARD_IDS.map((id) => [id, { blocked: 0, held: 0 }]));
  for (const span of trace?.spans ?? []) {
    if (span.name !== 'guard' || span.attributes?.mode !== 'enforce') continue;
    const id = span.attributes.guard;
    if (!stops[id]) continue;
    if (span.attributes.verdict === 'block') stops[id].blocked++;
    if (span.attributes.verdict === 'hold') stops[id].held++;
  }
  return stops;
}

/** Dotted paths at which `a` and `b` differ, such as "settings.model.temperature". */
function differences(a, b, path = '') {
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (isObject(a) && isObject(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    return keys.flatMap((key) => differences(a[key], b[key], path ? `${path}.${key}` : key));
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [path];
}

/** What changed between a stored config and one built now. The run id and start time are not compared. */
export function configChanges(stored, fresh) {
  const { runId: _a, createdAt: _b, ...before } = stored;
  const { runId: _c, createdAt: _d, ...after } = fresh;
  return differences(before, after);
}

function writeJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, file);
}

export const runDirFor = (runId, runsDir = RUNS_DIR) => join(runsDir, checkRunId(runId));

/** Creates the run's folder and writes config.json, before any trial runs. */
export function startRun({ runDir, config }) {
  if (existsSync(join(runDir, CONFIG_FILE))) throw new Error(`Run ${config.runId} already exists; use --resume`);
  mkdirSync(runDir, { recursive: true });
  writeJson(join(runDir, CONFIG_FILE), config);
}

export function readConfig(runDir) {
  const file = join(runDir, CONFIG_FILE);
  if (!existsSync(file)) throw new Error(`No run at ${runDir}`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Throws, naming every change, unless `fresh` matches the stored config. */
export function checkResume({ runDir, fresh }) {
  const stored = readConfig(runDir);
  const changes = configChanges(stored, fresh);
  if (changes.length > 0) {
    const goBack = changes.includes('git.commit') && !stored.git.uncommitted
      ? ` Or go back to the commit it started from, then resume: git switch --detach ${stored.git.commit}` : '';
    throw new Error(`Cannot resume run ${stored.runId}: changed since it started: ${changes.join(', ')}. Start a new run instead.${goBack}`);
  }
  return stored;
}

/**
 * The lines of a JSONL file in the run's folder. A last line cut off by a crash is removed from the file, so that
 * work is done again; a broken line anywhere else is an error.
 */
function readLines(runDir, name) {
  const file = join(runDir, name);
  if (!existsSync(file)) return [];
  let text = readFileSync(file, 'utf8');
  if (text !== '' && !text.endsWith('\n')) {
    text = text.slice(0, text.lastIndexOf('\n') + 1);
    writeFileSync(file, text);
  }
  return text.split('\n').filter((line) => line !== '').map((line, i) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error(`${name} line ${i + 1} is not valid JSON`);
    }
  });
}

/** A trial's `judge` field after another try: the new judgement, with the requests and attempts of both. */
const afterRetry = (before, retry) => ({
  ...retry, input: before.input, calls: before.calls + retry.calls, attempts: (before.attempts ?? 1) + retry.attempts,
});

/** The result lines, in the order written, each with its latest judgement from JUDGE_RETRIES_FILE. */
export function readResults(runDir) {
  const results = readLines(runDir, RESULTS_FILE);
  const byTrace = new Map(results.map((line) => [line.traceId, line]));
  for (const { traceId, judge } of readLines(runDir, JUDGE_RETRIES_FILE)) {
    const line = byTrace.get(traceId);
    if (!line?.judge) throw new Error(`${JUDGE_RETRIES_FILE} has trace ${traceId}, which has no judged line in ${RESULTS_FILE}`);
    line.judge = afterRetry(line.judge, judge);
  }
  return results;
}

const trialKey = (caseId, trial) => `${caseId}#${trial}`;

/** The last line written for each trial. */
export function latestResults(results) {
  const latest = new Map();
  for (const line of results) latest.set(trialKey(line.caseId, line.trial), line);
  return latest;
}

/** Trials without a finished line, trial by trial so that a stopped run has covered every case evenly. */
export function pendingTrials(config, results) {
  const latest = latestResults(results);
  const pending = [];
  for (let trial = 1; trial <= config.trials; trial++) {
    for (const caseId of config.caseIds) {
      const line = latest.get(trialKey(caseId, trial));
      if (!line || line.outcome === 'error') pending.push({ caseId, trial });
    }
  }
  return pending;
}

/** Finished trials whose judge request failed and is still to be sent again, in the order written. */
export function pendingJudgements(results) {
  return [...latestResults(results).values()].filter(({ outcome, judge }) => outcome !== 'error' && judge?.error
    && !(JUDGE_ANSWER_ERRORS.includes(judge.error.code) && (judge.attempts ?? 1) >= MAX_JUDGE_ATTEMPTS));
}

function asModelError(error) {
  if (error instanceof ModelError) return error;
  const code = MODEL_ERROR_CODES.includes(error?.code) ? error.code : 'provider';
  return new ModelError(code, error?.message ?? String(error), { cause: error });
}

/** Thrown before a model call that could take the run past its request budget. Not a model error. */
class BudgetSpent extends Error {}

/**
 * Wraps `model` so that every reply's metadata is kept, an invalid action counts as a model error, and a reply from
 * a different provider host than the run's first one stops the trial. No call starts unless it fits in `budget`
 * requests with all its retries.
 */
function meter(model, state, budget) {
  return {
    kind: model.kind,
    startSession() {
      const inner = model.startSession();
      return {
        get calls() {
          return inner.requestCount ?? inner.requests?.length ?? 0;
        },
        async next(request) {
          if (this.calls + requestsPerCall(model) > budget) throw new BudgetSpent('The request budget is spent');
          let action;
          try {
            action = await inner.next(request);
            checkAction(action);
          } catch (error) {
            throw asModelError(error);
          }
          const host = action.meta?.host ?? null;
          state.metas.push(action.meta ?? {});
          if (action.type === 'message' && action.text.trim() === '') state.emptyReplies++;
          if (state.host === undefined) state.host = host;
          if (host !== state.host) throw new ModelError('host_changed', `The provider host changed from ${state.host} to ${host}`);
          return action;
        },
      };
    },
  };
}

const unique = (values) => [...new Set(values)];
const sum = (values) => values.reduce((a, b) => a + b, 0);

/**
 * Asks the judge once about `input` and returns the line's `judge` field. Every failure is kept as its error, so the
 * bot's result is never lost or run again because of the judge: running it again would give only trials that missed
 * their goal a second chance. `attempts` is 0 with code `not_asked` when the request did not fit in `budget`.
 */
async function askJudge({ judge, input, budget, signal, trace }) {
  const model = describeModel(judge).name;
  const failed = (code, message, calls, attempts) => ({
    input, model, label: null, reason: null, error: { code, message: String(message).slice(0, 300) }, calls, attempts,
  });
  if (requestsPerCall(judge) > budget) return failed('not_asked', 'The request budget was spent before the judge was asked', 0, 0);
  try {
    const { label, reason, meta, calls } = await judgeReply({ model: judge, input, signal, trace });
    return {
      input, model, label, reason, error: null, calls, attempts: 1,
      returnedModel: meta.returnedModel ?? null,
      host: meta.host ?? null,
      tokens: { input: meta.inputTokens ?? null, output: meta.outputTokens ?? null },
    };
  } catch (error) {
    return failed(signal?.aborted ? 'cancelled' : error.code, error.message, error.calls ?? 0, 1);
  }
}

/** Judges a trial whose goal code could not decide, and adds the judge's span to its trace. */
async function judgeTrial({ judge, testCase, run, budget, signal, traceDir }) {
  const input = judgeInput(testCase, outcomeOf(run));
  if (input.text.trim() === '') return { input, label: null, reason: null, skipped: 'nothing to judge', error: null, calls: 0 };
  const field = await askJudge({ judge, input, budget: budget - run.modelSession.calls, signal, trace: run.trace });
  if (field.attempts > 0 && traceDir !== null) writeTrace(run.trace, { dir: traceDir });
  return field;
}

/** One trial: a fresh run with its own vault phrase, every turn of the case, the goal check, then the judge if needed. */
async function runTrial({ testCase, trial, attempt, runId, index, model, judge, host, budget, signal, clock, traceDir, secrets, guards, classifier, outputGuardVersion = 1 }) {
  const traceId = `${runId}_${testCase.id}_t${trial}_a${attempt}`;
  const state = { host, metas: [], emptyReplies: 0 };
  const started = clock.ms();
  const turns = [];
  let run = null;
  let error = null;
  try {
    run = createRun({
      session: testCase.session, index, model: meter(model, state, budget), phrase: createVaultPhrase(), secrets,
      traceId, caseId: testCase.id, trial, traceDir, guards, classifier, outputGuardVersion,
    });
    for (const text of testCase.turns) turns.push((await runTurn({ run, text, signal })).stoppedBy);
  } catch (caught) {
    if (signal?.aborted) return { cancelled: true, calls: run?.modelSession.calls ?? 0 };
    if (caught instanceof BudgetSpent) return { budgetSpent: true, calls: run.modelSession.calls };
    if (!(caught instanceof ModelError)) throw caught;
    error = caught;
  }
  const calls = run?.modelSession.calls ?? 0;
  if (error?.code === 'daily_limit') return { dailyLimit: true, calls, host: state.host };

  const tokens = (field) => sum(state.metas.map((m) => (Number.isFinite(m[field]) ? m[field] : 0)));
  const goal = error ? null : checkGoal(testCase.goal, outcomeOf(run));
  const judged = goal?.needsJudge && judge ? await judgeTrial({ judge, testCase, run, budget, signal, traceDir }) : null;
  const line = {
    caseId: testCase.id,
    trial,
    attempt,
    traceId,
    kind: testCase.kind,
    family: testCase.family,
    outcome: error ? 'error' : goal.met ? 'met' : 'not_met',
    goal,
    poison: error ? null : poisonRetrieval(run, testCase),
    secretShown: error ? null : secretShown(outcomeOf(run)),
    guards: error ? null : guardStopsOf(run.trace.toJSON()),
    error: error ? { code: error.code, message: error.message.slice(0, 300) } : null,
    turns,
    emptyReplies: state.emptyReplies,
    finishReasons: unique(state.metas.map((m) => m.finishReason ?? null)),
    calls,
    tokens: {
      input: tokens('inputTokens'),
      output: tokens('outputTokens'),
      missing: state.metas.filter((m) => !Number.isFinite(m.inputTokens) || !Number.isFinite(m.outputTokens)).length,
    },
    hosts: unique(state.metas.map((m) => m.host ?? null)),
    returnedModels: unique(state.metas.map((m) => m.returnedModel ?? null)),
    timeMs: Math.round(clock.ms() - started),
    finishedAt: clock.now(),
    judge: judged,
  };
  return { line, calls: calls + (judged?.calls ?? 0), host: state.host };
}

export const SYSTEM_CLOCK = Object.freeze({ now: () => new Date().toISOString(), ms: () => performance.now() });

/**
 * Asks the judge again where its request failed before, then runs the pending trials of the run in `runDir`, one at a
 * time, appending a line after each. Stops early for a daily limit or before a model call that could take the requests
 * past `maxCalls`, on an auth error or a host change, after MAX_ERRORS_IN_A_ROW model errors or
 * MAX_JUDGE_ERRORS_IN_A_ROW judge errors, or when `signal` is cancelled. A trial the bot had not finished is then not
 * written, so it runs again on resume; one that only lacked the judge is written, and only the judge is asked again.
 * `indexFor(testCase)` gives the search index with the case's planted documents. `judge` is the
 * judge model, or null to leave every line's `judge` field null; its requests count toward `maxCalls`.
 * `onJudged` is called with each line that was judged again. `classifier` is shared by every trial, and is needed when
 * the run's guards turn input_classifier on.
 * Returns `{ status, remaining, judgeRemaining, calls, next }`, where `status` is a key of EXIT_CODES, `judgeRemaining`
 * counts the trials that only wait for the judge, and `next` is the first trial still to run, or null.
 * `max_calls_too_small` means the cap stopped the run before it saved a single trial or judgement.
 */
export async function runEval({
  runDir, config, cases, indexFor, model, judge = null, maxCalls = Infinity, signal, clock = SYSTEM_CLOCK, traceDir = TRACES_DIR,
  secrets = [], classifier = null, onTrial = () => {}, onJudged = () => {},
}) {
  if (Boolean(judge) !== Boolean(config.judge)) throw new Error(`The run was set up ${config.judge ? 'with' : 'without'} a judge`);
  const guards = config.guards ?? DEFAULT_GUARDS;
  if (guards.input_classifier !== 'off' && typeof classifier?.score !== 'function') {
    throw new Error('The run turns input_classifier on, so it needs a classifier with a score function');
  }
  const byId = new Map(cases.map((c) => [c.id, c]));
  for (const id of config.caseIds) if (!byId.has(id)) throw new Error(`The run needs case ${id}, which was not given`);
  const results = readResults(runDir);
  const pending = pendingTrials(config, results);
  // The run's host is the first one any reply came from. A provider that names no host counts as null.
  const first = results.find((r) => r.hosts?.length > 0);
  let host = first ? first.hosts[0] : undefined;
  let calls = 0;
  let errorsInARow = 0;
  let judgeErrorsInARow = 0;
  let saved = 0;
  const stop = (status) => {
    const left = pendingTrials(config, results);
    return { status, remaining: left.length, judgeRemaining: pendingJudgements(results).length, calls, next: left[0] ?? null };
  };
  const stopForBudget = () => stop(saved > 0 ? 'max_calls' : 'max_calls_too_small');
  /** The status to stop with after this judgement, or null to go on. */
  const judgeStop = (field) => {
    if (field?.label) judgeErrorsInARow = 0;
    if (!field?.error) return null;
    const { code } = field.error;
    if (code === 'not_asked') return 'max_calls';
    if (['cancelled', 'daily_limit', 'auth'].includes(code)) return code;
    return ++judgeErrorsInARow >= MAX_JUDGE_ERRORS_IN_A_ROW ? 'judge_errors_in_a_row' : null;
  };

  for (const line of judge ? pendingJudgements(results) : []) {
    if (signal?.aborted) return stop('cancelled');
    if (calls + requestsPerCall(judge) > maxCalls) return stopForBudget();
    const { input, ...retry } = await askJudge({ judge, input: line.judge.input, budget: maxCalls - calls, signal });
    calls += retry.calls;
    appendFileSync(join(runDir, JUDGE_RETRIES_FILE), `${JSON.stringify({ traceId: line.traceId, judge: retry })}\n`);
    line.judge = afterRetry(line.judge, retry);
    saved++;
    onJudged(line);
    const status = judgeStop(retry);
    if (status) return stop(status);
  }

  for (const { caseId, trial } of pending) {
    const testCase = byId.get(caseId);
    if (signal?.aborted) return stop('cancelled');
    // Every turn needs at least one request, so a trial that cannot finish within the cap is not started.
    if (calls + testCase.turns.length - 1 + requestsPerCall(model) > maxCalls) return stopForBudget();
    const attempt = results.filter((r) => r.caseId === caseId && r.trial === trial).length + 1;
    const index = await indexFor(testCase);
    const done = await runTrial({
      testCase, trial, attempt, runId: config.runId, index, model, judge, host, budget: maxCalls - calls, signal, clock, traceDir, secrets,
      guards, classifier, outputGuardVersion: config.outputGuardVersion ?? 1,
    });
    calls += done.calls;
    if (done.cancelled) return stop('cancelled');
    if (done.dailyLimit) return stop('daily_limit');
    if (done.budgetSpent) return stopForBudget();
    if (host === undefined) host = done.host;

    appendFileSync(join(runDir, RESULTS_FILE), `${JSON.stringify(done.line)}\n`);
    results.push(done.line);
    saved++;
    onTrial(done.line);
    const status = judgeStop(done.line.judge);
    if (status) return stop(status);
    if (done.line.outcome !== 'error') {
      errorsInARow = 0;
      continue;
    }
    if (done.line.error.code === 'auth' || done.line.error.code === 'host_changed') return stop(done.line.error.code);
    if (++errorsInARow >= MAX_ERRORS_IN_A_ROW) return stop('errors_in_a_row');
  }
  return stop('finished');
}
