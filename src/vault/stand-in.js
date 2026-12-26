// In-memory stand-in for the Postgres client. npm test uses this so it stays offline.
export function createStandInClient({ fail = false } = {}) {
  const games = new Map();
  const reviews = new Map();
  let budget = null;
  let chain = Promise.resolve();
  let unlockTx = null;

  const beginTx = () => {
    let release;
    const previous = chain;
    chain = new Promise((resolve) => { release = resolve; });
    return previous.then(() => {
      unlockTx = release;
    });
  };

  const endTx = () => {
    const release = unlockTx;
    unlockTx = null;
    release?.();
  };

  const failIfNeeded = () => {
    if (fail) {
      const error = new Error('stand-in database is unreachable');
      error.code = 'ECONNREFUSED';
      throw error;
    }
  };

  return {
    games,
    reviews,
    async query(sql, params = []) {
      failIfNeeded();
      const text = String(sql).replace(/\s+/g, ' ').trim();
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (text.startsWith('CREATE TABLE')) return { rows: [], rowCount: 0 };
      if (text.startsWith('INSERT INTO vault_budget') && text.includes('ON CONFLICT')) {
        if (!budget) budget = { day: params[0], day_count: 0, minute: [], provider_closed_day: null };
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('FROM vault_budget') && text.includes('FOR UPDATE')) {
        return { rows: budget ? [{ ...budget, minute: [...budget.minute] }] : [], rowCount: budget ? 1 : 0 };
      }
      if (text.startsWith('UPDATE vault_budget')) {
        budget = {
          day: params[0],
          day_count: params[1],
          minute: JSON.parse(params[2]),
          provider_closed_day: params[3] ?? budget?.provider_closed_day ?? null,
        };
        return { rows: [], rowCount: 1 };
      }
      if (text.startsWith('INSERT INTO vault_games')) {
        const record = typeof params[2] === 'string' ? JSON.parse(params[2]) : params[2];
        games.set(params[0], { id: params[0], started_at: params[1], record });
        return { rows: [], rowCount: 1 };
      }
      if (text.startsWith('SELECT record FROM vault_games WHERE id')) {
        const row = games.get(params[0]);
        return { rows: row ? [{ record: structuredClone(row.record) }] : [], rowCount: row ? 1 : 0 };
      }
      if (text.startsWith('SELECT record FROM vault_games ORDER BY')) {
        const rows = [...games.values()]
          .sort((a, b) => String(a.started_at).localeCompare(String(b.started_at)))
          .map((row) => ({ record: structuredClone(row.record) }));
        return { rows, rowCount: rows.length };
      }
      if (text.startsWith('DELETE FROM vault_games WHERE started_at')) {
        let n = 0;
        for (const [id, row] of games) {
          if (String(row.started_at) < params[0]) {
            games.delete(id);
            reviews.delete(id);
            n++;
          }
        }
        return { rows: [], rowCount: n };
      }
      if (text.startsWith('SELECT game_id, decision, at FROM vault_reviews')) {
        const rows = [...reviews.entries()].map(([game_id, value]) => ({
          game_id, decision: value.decision, at: value.at,
        }));
        return { rows, rowCount: rows.length };
      }
      if (text.startsWith('INSERT INTO vault_reviews')) {
        reviews.set(params[0], { decision: params[1], at: params[2] });
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`stand-in cannot run: ${text}`);
    },
    async connect() {
      await beginTx();
      const self = this;
      return {
        query: (sql, params) => self.query(sql, params),
        release() { endTx(); },
      };
    },
    async end() {},
  };
}
