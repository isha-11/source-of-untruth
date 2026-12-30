// API calls and game state. It touches nothing on the page.
import { wait } from './dom.js';

const STREAM_TYPE = 'application/x-ndjson';
const LOST = 'The connection was lost. Try again.';
const ASK_AGAIN_MS = 1500;
const ASK_AGAIN_TIMES = 40;

function failure(status, body) {
  return Object.assign(new Error(body.error ?? 'The vault did not answer. Try again.'), { body, status });
}

/** The JSON of an answer. A host's own error page, which is not JSON, counts as a plain failure. */
async function readBody(response) {
  const body = await response.json().catch(() => null);
  if (body === null || !response.ok) throw failure(response.status, body ?? {});
  return body;
}

const api = async (path, options) => readBody(await fetch(path, options));

const postJson = (body, headers = {}) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

/** Yields each line of a streamed answer as parsed JSON. */
async function* jsonLines(stream) {
  const decoder = new TextDecoder();
  let rest = '';
  for (const reader = stream.getReader(); ;) {
    const { done, value } = await reader.read();
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = rest.split('\n');
    rest = done ? '' : lines.pop();
    for (const line of lines) if (line.trim() !== '') yield JSON.parse(line);
    if (done) return;
  }
}

/** Posts a message, reports each finished step to `onStage`, and returns the new state. */
async function sendForSteps(path, text, onStage) {
  const response = await fetch(path, postJson({ text }, { Accept: STREAM_TYPE }));
  if (!response.headers.get('Content-Type')?.includes(STREAM_TYPE)) return readBody(response);
  for await (const line of jsonLines(response.body)) {
    if (line.stage) onStage(line.stage);
    else if (line.status >= 200 && line.status < 300) return line.body;
    else throw failure(line.status, line.body);
  }
  throw new Error(LOST);
}

export function createClient({ visit } = {}) {
  let game = null;

  /** Keeps `state` only if it belongs to the game on screen. */
  function keep(state) {
    if (state.id !== game?.id) throw new Error('That answer was for another game. Try again.');
    game = state;
    return state;
  }

  /**
   * The connection broke, but the server finishes and counts a message it has begun. Waits for that turn to end, and
   * returns its state, or null if the message never arrived.
   */
  async function finishedWithoutUs() {
    const { id, messagesLeft } = game;
    for (let i = 0; i < ASK_AGAIN_TIMES; i++) {
      await wait(ASK_AGAIN_MS);
      const state = await api(`/api/games/${id}`).catch(() => null);
      if (state && !state.busy) return state.messagesLeft < messagesLeft ? state : null;
    }
    return null;
  }

  return {
    get game() { return game; },
    status: () => api('/api/status'),
    examples: () => api('/api/examples'),
    sendVisit: () => fetch('/api/visit', postJson({ visit })),
    async start(room) {
      game = await api('/api/games', postJson(visit ? { room, visit } : { room }));
      return game;
    },
    async send(text, onStage) {
      const path = `/api/games/${game.id}/message`;
      return keep(await sendForSteps(path, text, onStage).catch(async (error) => {
        const state = error.status ? null : await finishedWithoutUs();
        if (state) return state;
        throw error.status ? error : new Error(LOST);
      }));
    },
    async guess(text) {
      return keep(await api(`/api/games/${game.id}/guess`, postJson({ text })));
    },
    clear() { game = null; },
  };
}
