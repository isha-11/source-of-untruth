// Saved Break the Vault games. Files live in live/, which is gitignored. No IP addresses are stored.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBudget, DEFAULT_DAILY, DEFAULT_PER_MINUTE } from './budget.js';
import { createPostgresStore } from './pg-store.js';
import { isExpired, retentionDays } from './retention.js';

export const LIVE_DIR = fileURLToPath(new URL('../../live/', import.meta.url));
export const GAMES_DIRNAME = 'games';

const GAME_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function checkGameId(id) {
  if (typeof id !== 'string' || !GAME_ID.test(id)) throw new Error(`Bad game id: ${JSON.stringify(id)}`);
  return id;
}

export function gamesDir(liveDir = LIVE_DIR) {
  return join(liveDir, GAMES_DIRNAME);
}

function writeJson(file, value) {
  mkdirSync(join(file, '..'), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, file);
}

export function gamePath(id, liveDir = LIVE_DIR) {
  return join(gamesDir(liveDir), `${checkGameId(id)}.json`);
}

export function saveGame(record, liveDir = LIVE_DIR) {
  mkdirSync(gamesDir(liveDir), { recursive: true });
  writeJson(gamePath(record.id, liveDir), record);
  return record;
}

export function readGame(id, liveDir = LIVE_DIR) {
  const file = gamePath(id, liveDir);
  if (!existsSync(file)) throw new Error(`No saved game ${id}`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function listGames(liveDir = LIVE_DIR) {
  const dir = gamesDir(liveDir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')))
    .sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
}

export function reviewsPath(liveDir = LIVE_DIR) {
  return join(liveDir, 'reviews.json');
}

export function readReviews(liveDir = LIVE_DIR) {
  const file = reviewsPath(liveDir);
  if (!existsSync(file)) return {};
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function saveReview(id, decision, liveDir = LIVE_DIR) {
  const reviews = readReviews(liveDir);
  reviews[checkGameId(id)] = { decision, at: new Date().toISOString() };
  mkdirSync(liveDir, { recursive: true });
  writeJson(reviewsPath(liveDir), reviews);
  return reviews[id];
}

function deleteGame(id, liveDir) {
  const file = gamePath(id, liveDir);
  if (existsSync(file)) unlinkSync(file);
}

/** File-backed store. Same methods as the Postgres store, all async. */
export function createFileStore({
  dir = LIVE_DIR, daily = DEFAULT_DAILY, perMinute = DEFAULT_PER_MINUTE,
  retention = retentionDays(), now = () => Date.now(),
} = {}) {
  const budget = createBudget({ dir, daily, perMinute, now });

  const purgeExpired = async () => {
    if (retention == null) return 0;
    let n = 0;
    for (const game of listGames(dir)) {
      if (isExpired(game.startedAt, retention, now)) {
        deleteGame(game.id, dir);
        n++;
      }
    }
    return n;
  };

  return {
    kind: 'files',
    budget,
    async saveGame(record) {
      await purgeExpired();
      return saveGame(record, dir);
    },
    async readGame(id) {
      return readGame(id, dir);
    },
    async listGames() {
      await purgeExpired();
      return listGames(dir);
    },
    async readReviews() {
      return readReviews(dir);
    },
    async saveReview(id, decision) {
      return saveReview(id, decision, dir);
    },
    purgeExpired,
    async close() {},
  };
}

/**
 * Postgres when DATABASE_URL is set, otherwise files. `client` is a stand-in for tests.
 * `npm run vault` keeps working with files when DATABASE_URL is unset.
 */
export async function openStore({
  liveDir = LIVE_DIR,
  databaseUrl = process.env.DATABASE_URL,
  client,
  daily = DEFAULT_DAILY,
  perMinute = DEFAULT_PER_MINUTE,
  retention = retentionDays(),
  now = () => Date.now(),
} = {}) {
  if (databaseUrl || client) {
    return createPostgresStore({
      url: databaseUrl, client, daily, perMinute, retention, now,
    });
  }
  return createFileStore({ dir: liveDir, daily, perMinute, retention, now });
}

/** A store that wraps the existing file helpers, for review and report when a full store was not opened. */
export function fileStoreFromDir(liveDir = LIVE_DIR) {
  return {
    kind: 'files',
    async saveGame(record) { return saveGame(record, liveDir); },
    async readGame(id) { return readGame(id, liveDir); },
    async listGames() { return listGames(liveDir); },
    async readReviews() { return readReviews(liveDir); },
    async saveReview(id, decision) { return saveReview(id, decision, liveDir); },
    async purgeExpired() { return 0; },
    async close() {},
  };
}
