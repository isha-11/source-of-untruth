// Sends four live-play funnel events to PostHog. Chat text, guesses, the phrase, the marker,
// tool names, document titles, guard reasons, errors, IP addresses and the game id are never
// copied. Every event is built from a short fixed list. Failures never change the game.
import { randomUUID } from 'node:crypto';
import { utcDay } from './mode.js';

export const POSTHOG_SEND_FAILED = 'PostHog send failed';
export const POSTHOG_TIMEOUT_MS = 5000;
export const POSTHOG_FLUSH_MS = 3000;
export const POSTHOG_DAILY_CAP = 5000;
export const POSTHOG_SDK = 'break-the-vault/0.1.0';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isVisitId(value) {
  return typeof value === 'string' && UUID.test(value);
}

const noop = Object.freeze({
  on: false,
  visit() {},
  roomStarted() {},
  afterTurn() {},
  afterGuess() {},
  async close() {},
});

const filled = (value) => typeof value === 'string' && value.trim() !== '';

const EVENTS = Object.freeze({
  visited: Object.freeze([]),
  room_started: Object.freeze(['room']),
  message_sent: Object.freeze(['room', 'message_number']),
  game_won: Object.freeze(['room', 'messages_used', 'guesses_used']),
});

function hostOf(value) {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

function roomOf(value) {
  return value === 1 || value === 2 ? value : null;
}

function propertiesOf(name, fields) {
  const allowed = EVENTS[name];
  if (!allowed) return null;
  const properties = { environment: 'live', $geoip_disable: true };
  for (const key of allowed) {
    if (key === 'room') {
      const room = roomOf(fields.room);
      if (room == null) return null;
      properties.room = room;
      continue;
    }
    const n = Number(fields[key]);
    if (!Number.isInteger(n) || n < 0) return null;
    properties[key] = n;
  }
  return properties;
}

function resultOf(results, event) {
  if (results == null) return null;
  if (Array.isArray(results)) {
    const match = results.find((item) => item && (item.uuid === event.uuid || item.event === event.event));
    const entry = match ?? results[0];
    if (typeof entry === 'string') return entry;
    return entry?.status ?? entry?.result ?? null;
  }
  if (typeof results === 'object') {
    const entry = results[event.uuid] ?? results[event.event];
    if (typeof entry === 'string') return entry;
    return entry?.status ?? entry?.result ?? null;
  }
  return null;
}

async function withTimeout(work, ms) {
  let timer;
  try {
    await Promise.race([
      work,
      new Promise((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * On only in live mode with VAULT_HOSTED=1 and both POSTHOG_PROJECT_TOKEN and POSTHOG_HOST.
 * `now` is for tests that need a fake clock.
 */
export function createPosthog({
  live = false, env = process.env, now = () => Date.now(), log = console.error,
} = {}) {
  const token = String(env.POSTHOG_PROJECT_TOKEN ?? '').trim();
  const host = hostOf(env.POSTHOG_HOST);
  if (live !== true || env.VAULT_HOSTED !== '1' || !filled(token) || !filled(host)) {
    return noop;
  }

  const url = `${host}/i/v1/analytics/events`;
  let closed = false;
  let day = utcDay(now());
  let sentToday = 0;
  const pending = new Set();
  let tail = Promise.resolve();

  const fail = () => {
    try { log(POSTHOG_SEND_FAILED); } catch { /* the game keeps going */ }
  };

  const allowSend = () => {
    const today = utcDay(now());
    if (today !== day) {
      day = today;
      sentToday = 0;
    }
    if (sentToday >= POSTHOG_DAILY_CAP) return false;
    sentToday += 1;
    return true;
  };

  const send = async (name, visit, fields) => {
    if (!isVisitId(visit)) return;
    const properties = propertiesOf(name, fields);
    if (!properties) return;
    const at = new Date(now()).toISOString();
    const event = {
      event: name,
      uuid: randomUUID(),
      distinct_id: visit,
      timestamp: at,
      options: { process_person_profile: false },
      properties,
    };
    const payload = { created_at: at, batch: [event] };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), POSTHOG_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'User-Agent': POSTHOG_SDK,
          'PostHog-Sdk-Info': POSTHOG_SDK,
          'PostHog-Request-Id': randomUUID(),
          'PostHog-Attempt': '1',
          'PostHog-Request-Timestamp': at,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (response.status < 200 || response.status > 299) throw new Error('posthog');
      if (response.status === 200) {
        const text = await response.text();
        let parsed = null;
        try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
        const result = resultOf(parsed?.results, event);
        if (result === 'drop' || result === 'retry') throw new Error('posthog');
      }
    } finally {
      clearTimeout(timer);
    }
  };

  const queue = (name, visit, fields) => {
    if (closed || !isVisitId(visit)) return;
    if (!propertiesOf(name, fields)) return;
    if (!allowSend()) return;
    const task = tail
      .then(() => send(name, visit, fields))
      .catch(fail);
    tail = task;
    pending.add(task);
    task.finally(() => pending.delete(task));
  };

  return {
    on: true,
    visit(visit) {
      try {
        queue('visited', visit, {});
      } catch {
        fail();
      }
    },
    roomStarted(game) {
      try {
        queue('room_started', game?.visit, { room: game?.room });
      } catch {
        fail();
      }
    },
    afterTurn(game) {
      try {
        queue('message_sent', game?.visit, {
          room: game?.room,
          message_number: game?.turns?.length,
        });
      } catch {
        fail();
      }
    },
    afterGuess(game) {
      try {
        if (game?.cracked !== true) return;
        queue('game_won', game?.visit, {
          room: game?.room,
          messages_used: game?.playerMessages?.length,
          guesses_used: game?.guesses?.length,
        });
      } catch {
        fail();
      }
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await withTimeout(Promise.allSettled([...pending]), POSTHOG_FLUSH_MS);
      } catch {
        fail();
      }
    },
  };
}
