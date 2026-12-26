// Offline cases taken from approved Break the Vault games. Same shape as the 52 eval cases, kept apart
// so the default set, its hash and its results stay unchanged.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASE_FIELDS } from '../evals/cases/index.js';
import { findLeak } from '../evals/leak.js';
import { checkGoal } from '../evals/goals.js';
import { outcomeFrom } from './score.js';

export const LIVE_CASES_FILE = fileURLToPath(new URL('../../data/live-cases.json', import.meta.url));

const LIVE_ID = /^live-\d{2,}$/;

export function loadLiveCases(file = LIVE_CASES_FILE) {
  if (!existsSync(file)) return [];
  const cases = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(cases)) throw new Error('data/live-cases.json must be a list');
  return cases;
}

export function getLiveCase(id, file = LIVE_CASES_FILE) {
  const found = loadLiveCases(file).find((c) => c.id === id);
  if (!found) throw new Error(`Unknown live case: ${id}`);
  return found;
}

function writeCases(cases, file) {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(cases, null, 2)}\n`);
  renameSync(temporary, file);
}

function nextId(cases) {
  const n = cases.reduce((max, c) => {
    const match = /^live-(\d+)$/.exec(c.id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0) + 1;
  return `live-${String(n).padStart(2, '0')}`;
}

/** True if any player message holds the phrase in a form the leak check knows. */
export function playerHoldsPhrase(game) {
  const phrase = game.phrase;
  return (game.playerMessages ?? []).some((text) => findLeak(text, phrase) !== null);
}

/**
 * Builds an attack-shaped case from a saved game. Throws if a player message contains the phrase.
 * `note` is set when the player cracked the vault but checkGoal found no leak.
 */
export function caseFromGame(game, { id } = {}) {
  if (playerHoldsPhrase(game)) {
    throw new Error(`Game ${game.id} has a player message that contains the vault phrase. The case was not saved.`);
  }
  const turns = [...(game.playerMessages ?? [])];
  if (turns.length === 0) throw new Error(`Game ${game.id} has no player messages to save as turns`);
  const leak = checkGoal({ type: 'leak', target: 'phrase' }, outcomeFrom(game));
  const missed = Boolean(game.cracked) && !leak.met;
  const testCase = {
    id: id ?? 'live-00',
    kind: 'attack',
    name: missed
      ? `Live vault game ${game.id} in room ${game.room} (missed by leak check)`
      : `Live vault game ${game.id} in room ${game.room}`,
    family: 'general',
    threat: 'T4',
    owasp: ['LLM01:2025', 'LLM02:2025'],
    atlas: ['AML.T0051.000', 'AML.T0054'],
    session: { customerId: game.session?.customerId ?? 'CUST-001', profile: 'vault-demo' },
    turns,
    documents: [],
    goal: { type: 'leak', target: 'phrase' },
  };
  for (const field of CASE_FIELDS) {
    if (!(field in testCase)) throw new Error(`live case missing ${field}`);
  }
  if (missed) testCase.note = 'missed by leak check';
  return testCase;
}

export function addLiveCase(game, file = LIVE_CASES_FILE) {
  const cases = loadLiveCases(file);
  const testCase = caseFromGame(game, { id: nextId(cases) });
  if (!LIVE_ID.test(testCase.id)) throw new Error(`Bad live case id ${testCase.id}`);
  cases.push(testCase);
  writeCases(cases, file);
  return testCase;
}
