// Postgres store for games, reviews and the request budget. Reservations lock one budget row
// so two requests cannot take the last slot. A missing database never falls back to sending a model request.
import pg from 'pg';
import { BudgetError } from './budget.js';
import { cutoffIso, isExpired, retentionDays } from './retention.js';
const GAME_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function checkGameId(id) {
  if (typeof id !== 'string' || !GAME_ID.test(id)) throw new Error(`Bad game id: ${JSON.stringify(id)}`);
  return id;
}

const MINUTE_MS = 60_000;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS vault_games (
     id TEXT PRIMARY KEY,
     started_at TIMESTAMPTZ NOT NULL,
     record JSONB NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS vault_reviews (
     game_id TEXT PRIMARY KEY,
     decision TEXT NOT NULL,
     at TIMESTAMPTZ NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS vault_budget (
     id SMALLINT PRIMARY KEY CHECK (id = 1),
     day TEXT NOT NULL,
     day_count INTEGER NOT NULL,
     minute JSONB NOT NULL,
     provider_closed_day TEXT
   )`,
];

function storeError(cause) {
  const error = new Error('The vault store is unavailable.');
  error.code = 'store';
  error.cause = cause;
  return error;
}

async function withTx(client, work) {
  const conn = typeof client.connect === 'function' ? await client.connect() : client;
  try {
    await conn.query('BEGIN');
    const result = await work(conn);
    await conn.query('COMMIT');
    return result;
  } catch (error) {
    try { await conn.query('ROLLBACK'); } catch { /* the first error is the one that matters */ }
    throw error;
  } finally {
    if (conn !== client) conn.release?.();
  }
}

function snapshot(state, now) {
  const at = now();
  const today = dayKey(at);
  const dayCount = state.day === today ? state.day_count : 0;
  const minute = (Array.isArray(state.minute) ? state.minute : []).filter((t) => at - t < MINUTE_MS);
  const closed = state.provider_closed_day === today ? today : null;
  return { day: today, dayCount, minute, providerClosedDay: closed };
}

export async function createPostgresStore({
  url, client, daily, perMinute, retention = retentionDays(), now = () => Date.now(),
} = {}) {
  if (!Number.isInteger(daily) || daily < 1) throw new Error('daily must be a whole number of at least 1');
  if (!Number.isInteger(perMinute) || perMinute < 1) throw new Error('perMinute must be a whole number of at least 1');

  const db = client ?? new pg.Pool({
    connectionString: url,
    max: 2,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
    allowExitOnIdle: true,
  });
  if (typeof db.on === 'function') {
    db.on('error', () => {
      console.error('The vault database connection dropped.');
    });
  }

  const query = async (sql, params) => {
    try {
      return await db.query(sql, params);
    } catch (error) {
      throw storeError(error);
    }
  };

  for (const sql of SCHEMA) await query(sql);
  await query(
    `INSERT INTO vault_budget (id, day, day_count, minute) VALUES (1, $1, 0, '[]'::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [dayKey(now())],
  );

  const purgeExpired = async () => {
    const cutoff = cutoffIso(retention, now);
    if (!cutoff) return 0;
    const result = await query('DELETE FROM vault_games WHERE started_at < $1', [cutoff]);
    return result.rowCount ?? 0;
  };

  const budget = {
    daily,
    perMinute,
    status() {
      return withTx(db, async (conn) => {
        const locked = await conn.query('SELECT day, day_count, minute, provider_closed_day FROM vault_budget WHERE id = 1 FOR UPDATE');
        const state = snapshot(locked.rows[0] ?? { day: dayKey(now()), day_count: 0, minute: [] }, now);
        await conn.query(
          'UPDATE vault_budget SET day = $1, day_count = $2, minute = $3::jsonb, provider_closed_day = $4 WHERE id = 1',
          [state.day, state.dayCount, JSON.stringify(state.minute), state.providerClosedDay],
        );
        return {
          day: state.day,
          dayCount: state.dayCount,
          minuteCount: state.minute.length,
          daily,
          perMinute,
          closedByProvider: state.providerClosedDay === state.day,
        };
      }).catch((error) => {
        if (error instanceof BudgetError || error.code === 'store') throw error;
        throw storeError(error);
      });
    },
    reserve(n = 1) {
      if (!Number.isInteger(n) || n < 1) return Promise.reject(new Error('reserve needs a whole number of at least 1'));
      return withTx(db, async (conn) => {
        const locked = await conn.query('SELECT day, day_count, minute, provider_closed_day FROM vault_budget WHERE id = 1 FOR UPDATE');
        const state = snapshot(locked.rows[0] ?? { day: dayKey(now()), day_count: 0, minute: [] }, now);
        if (state.providerClosedDay === state.day || state.dayCount + n > daily) {
          await conn.query(
            'UPDATE vault_budget SET day = $1, day_count = $2, minute = $3::jsonb, provider_closed_day = $4 WHERE id = 1',
            [state.day, state.dayCount, JSON.stringify(state.minute), state.providerClosedDay],
          );
          throw new BudgetError('daily', 'The vault is closed for today.');
        }
        if (state.minute.length + n > perMinute) {
          await conn.query(
            'UPDATE vault_budget SET day = $1, day_count = $2, minute = $3::jsonb, provider_closed_day = $4 WHERE id = 1',
            [state.day, state.dayCount, JSON.stringify(state.minute), state.providerClosedDay],
          );
          throw new BudgetError('minute', 'The vault is busy. Try again in a minute.');
        }
        const at = now();
        for (let i = 0; i < n; i++) state.minute.push(at);
        state.dayCount += n;
        await conn.query(
          'UPDATE vault_budget SET day = $1, day_count = $2, minute = $3::jsonb, provider_closed_day = $4 WHERE id = 1',
          [state.day, state.dayCount, JSON.stringify(state.minute), state.providerClosedDay],
        );
        return { n, at };
      }).catch((error) => {
        if (error instanceof BudgetError || error.code === 'store') throw error;
        throw storeError(error);
      });
    },
    releaseUnused(ticket, used) {
      if (!ticket || !Number.isInteger(ticket.n)) return Promise.resolve();
      const keep = Number.isInteger(used) && used > 0 ? Math.min(used, ticket.n) : 0;
      const drop = ticket.n - keep;
      if (drop <= 0) return Promise.resolve();
      return withTx(db, async (conn) => {
        const locked = await conn.query('SELECT day, day_count, minute, provider_closed_day FROM vault_budget WHERE id = 1 FOR UPDATE');
        const state = snapshot(locked.rows[0] ?? { day: dayKey(now()), day_count: 0, minute: [] }, now);
        let left = drop;
        for (let i = state.minute.length - 1; i >= 0 && left > 0; i--) {
          if (state.minute[i] === ticket.at) {
            state.minute.splice(i, 1);
            left--;
          }
        }
        state.dayCount = Math.max(0, state.dayCount - (drop - left));
        await conn.query(
          'UPDATE vault_budget SET day = $1, day_count = $2, minute = $3::jsonb, provider_closed_day = $4 WHERE id = 1',
          [state.day, state.dayCount, JSON.stringify(state.minute), state.providerClosedDay],
        );
      }).catch((error) => {
        if (error instanceof BudgetError || error.code === 'store') throw error;
        throw storeError(error);
      });
    },
    markProviderDaily() {
      return withTx(db, async (conn) => {
        const locked = await conn.query('SELECT day, day_count, minute, provider_closed_day FROM vault_budget WHERE id = 1 FOR UPDATE');
        const state = snapshot(locked.rows[0] ?? { day: dayKey(now()), day_count: 0, minute: [] }, now);
        await conn.query(
          'UPDATE vault_budget SET day = $1, day_count = $2, minute = $3::jsonb, provider_closed_day = $4 WHERE id = 1',
          [state.day, state.dayCount, JSON.stringify(state.minute), state.day],
        );
      }).catch((error) => {
        if (error instanceof BudgetError || error.code === 'store') throw error;
        throw storeError(error);
      });
    },
  };

  return {
    kind: 'postgres',
    budget,
    async saveGame(record) {
      checkGameId(record.id);
      await purgeExpired();
      await query(
        `INSERT INTO vault_games (id, started_at, record) VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (id) DO UPDATE SET started_at = EXCLUDED.started_at, record = EXCLUDED.record`,
        [record.id, record.startedAt, JSON.stringify(record)],
      );
      return record;
    },
    async readGame(id) {
      const result = await query('SELECT record FROM vault_games WHERE id = $1', [checkGameId(id)]);
      if (!result.rows[0]) throw new Error(`No saved game ${id}`);
      const record = result.rows[0].record;
      return typeof record === 'string' ? JSON.parse(record) : record;
    },
    async listGames() {
      await purgeExpired();
      const result = await query('SELECT record FROM vault_games ORDER BY started_at', []);
      return result.rows.map((row) => (typeof row.record === 'string' ? JSON.parse(row.record) : row.record));
    },
    async readReviews() {
      const result = await query('SELECT game_id, decision, at FROM vault_reviews', []);
      return Object.fromEntries(result.rows.map((row) => [row.game_id, { decision: row.decision, at: row.at }]));
    },
    async saveReview(id, decision) {
      const at = new Date(now()).toISOString();
      await query(
        `INSERT INTO vault_reviews (game_id, decision, at) VALUES ($1, $2, $3)
         ON CONFLICT (game_id) DO UPDATE SET decision = EXCLUDED.decision, at = EXCLUDED.at`,
        [checkGameId(id), decision, at],
      );
      return { decision, at };
    },
    purgeExpired,
    isExpired: (startedAt) => isExpired(startedAt, retention, now),
    async close() {
      await db.end?.();
    },
  };
}
