// Saved Break the Vault games. Files live in live/, which is gitignored. No IP addresses are stored.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
