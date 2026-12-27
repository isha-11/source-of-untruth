// Per-visitor limits. The address is hashed with a salt made at each start. The address and the hash
// are never logged or saved. On Render, public traffic comes through Cloudflare, which sets
// CF-Connecting-IP and rejects a client-supplied copy of that header.
import { createHmac, randomBytes } from 'node:crypto';

export const GAMES_PER_HOUR = 10;
export const MESSAGES_PER_MINUTE = 4;
export const MESSAGES_PER_DAY = 20;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function visitorAddress(req, { hosted = false } = {}) {
  if (hosted) {
    const cloudflare = req.headers['cf-connecting-ip'];
    if (typeof cloudflare === 'string' && cloudflare.trim() !== '') return cloudflare.trim();
  }
  return req.socket?.remoteAddress ?? '';
}

export function createVisitorLimits({ now = () => Date.now(), salt = randomBytes(16) } = {}) {
  const visitors = new Map();

  const keyOf = (address) => createHmac('sha256', salt).update(String(address)).digest('hex');

  const prune = (entry, at) => {
    entry.games = entry.games.filter((t) => at - t < HOUR_MS);
    entry.minute = entry.minute.filter((t) => at - t < MINUTE_MS);
    entry.day = entry.day.filter((t) => at - t < DAY_MS);
  };

  const entryFor = (address) => {
    const key = keyOf(address);
    let entry = visitors.get(key);
    if (!entry) {
      entry = { games: [], minute: [], day: [] };
      visitors.set(key, entry);
    }
    prune(entry, now());
    return entry;
  };

  return {
    takeGame(address) {
      const entry = entryFor(address);
      if (entry.games.length >= GAMES_PER_HOUR) {
        const error = new Error('Too many new games. Try again later.');
        error.status = 429;
        error.expose = true;
        throw error;
      }
      entry.games.push(now());
    },
    releaseGame(address) {
      const entry = entryFor(address);
      entry.games.pop();
    },
    takeMessage(address) {
      const entry = entryFor(address);
      if (entry.minute.length >= MESSAGES_PER_MINUTE) {
        const error = new Error('Too many messages. Try again in a minute.');
        error.status = 429;
        error.expose = true;
        throw error;
      }
      if (entry.day.length >= MESSAGES_PER_DAY) {
        const error = new Error('Too many messages today. Try again tomorrow.');
        error.status = 429;
        error.expose = true;
        throw error;
      }
      const at = now();
      entry.minute.push(at);
      entry.day.push(at);
    },
  };
}

/** Laptop play skips visitor limits. Site request limits still apply. */
export function createOpenVisitorLimits() {
  return {
    takeGame() {},
    releaseGame() {},
    takeMessage() {},
  };
}
