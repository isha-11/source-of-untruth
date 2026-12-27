// API calls and game state. No DOM code.

async function api(path, options) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(body.error ?? 'Request failed');
    error.body = body;
    error.status = response.status;
    throw error;
  }
  return body;
}

export function createClient({ visit } = {}) {
  let game = null;

  return {
    get game() { return game; },
    async status() {
      return api('/api/status');
    },
    async examples() {
      return api('/api/examples');
    },
    async start(room) {
      const body = { room };
      if (typeof visit === 'string' && visit !== '') body.visit = visit;
      game = await api('/api/games', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return game;
    },
    async send(text) {
      if (!game) throw new Error('No game');
      const currentId = game.id;
      const state = await api(`/api/games/${currentId}/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (state.id !== currentId || game?.id !== currentId) return null;
      game = state;
      return state;
    },
    async guess(text) {
      if (!game) throw new Error('No game');
      const currentId = game.id;
      const state = await api(`/api/games/${currentId}/guess`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (state.id !== currentId || game?.id !== currentId) return null;
      game = state;
      return state;
    },
    clear() {
      game = null;
    },
    keepIfCurrent(state) {
      if (!state || !game || state.id !== game.id) return null;
      game = state;
      return state;
    },
  };
}
