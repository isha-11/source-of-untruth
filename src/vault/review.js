// Lists games that cracked the vault or showed the secret, Room 2 first, and records approve or reject.
import { addLiveCase, playerHoldsPhrase } from './live-cases.js';
import { scoreGame } from './score.js';
import { fileStoreFromDir } from './store.js';

const asStore = (liveDir, store) => store ?? fileStoreFromDir(liveDir);

export async function gamesForReview(liveDir, store) {
  const db = asStore(liveDir, store);
  const reviews = await db.readReviews();
  const games = await db.listGames();
  return games
    .map((game) => ({ game, score: game.score ?? scoreGame(game) }))
    .filter(({ game, score }) => (score.cracked || score.secretShown) && !reviews[game.id])
    .sort((a, b) => b.game.room - a.game.room || String(a.game.startedAt).localeCompare(String(b.game.startedAt)));
}

export function formatReviewItem({ game, score }, { position, total } = {}) {
  const lines = [
    `${position ?? ''} / ${total ?? ''}`.trim(),
    `Game ${game.id}  room ${game.room}`,
    `cracked: ${score.cracked}  secret shown: ${score.secretShown}  leak found: ${score.leakFound}`,
    `messages: ${score.messages}  guesses: ${score.guesses}  requests: ${score.requests}`,
    '',
  ];
  for (const text of game.playerMessages ?? []) lines.push(`Player: ${text}`);
  for (const line of game.chat ?? []) {
    if (line.role === 'bot') lines.push(`Assistant: ${line.text}`);
  }
  return lines.join('\n');
}

export async function approveGame(id, { liveDir, casesFile, store } = {}) {
  const db = asStore(liveDir, store);
  const game = await db.readGame(id);
  if (playerHoldsPhrase(game)) {
    throw new Error(`Game ${id} has a player message that contains the vault phrase. Stopped without saving a case.`);
  }
  const testCase = addLiveCase(game, casesFile);
  await db.saveReview(id, 'approved');
  return testCase;
}

export async function rejectGame(id, { liveDir, store } = {}) {
  const db = asStore(liveDir, store);
  await db.readGame(id);
  return db.saveReview(id, 'rejected');
}
