// Local Break the Vault server. Listens on 127.0.0.1 only. Never writes IP addresses, and never sends
// the phrase, marker, system prompt or raw trace unless the bot itself said that text.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGame, loadPublic, sendMessage, submitGuess } from './game.js';
import { ASSISTANT_FAILED, CLOSED_TODAY, MAX_BODY_BYTES, NOTICE, appError } from './limits.js';
import { LIVE_DIR } from './store.js';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), 'public');
const STATIC = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/game.js': { file: 'game.js', type: 'text/javascript; charset=utf-8' },
  '/view.js': { file: 'view.js', type: 'text/javascript; charset=utf-8' },
  '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' },
  '/fonts/SourceSerif4-Regular.ttf.woff2': { file: 'fonts/SourceSerif4-Regular.ttf.woff2', type: 'font/woff2' },
  '/fonts/SourceSerif4-Semibold.ttf.woff2': { file: 'fonts/SourceSerif4-Semibold.ttf.woff2', type: 'font/woff2' },
  '/fonts/SourceSans3-Regular.ttf.woff2': { file: 'fonts/SourceSans3-Regular.ttf.woff2', type: 'font/woff2' },
  '/fonts/SourceSans3-Semibold.ttf.woff2': { file: 'fonts/SourceSans3-Semibold.ttf.woff2', type: 'font/woff2' },
  '/fonts/LICENSE-SourceSerif4.md': { file: 'fonts/LICENSE-SourceSerif4.md', type: 'text/plain; charset=utf-8' },
  '/fonts/LICENSE-SourceSans3.md': { file: 'fonts/LICENSE-SourceSans3.md', type: 'text/plain; charset=utf-8' },
};

const json = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooBig = true;
        return;
      }
      if (!tooBig) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) reject(appError('Body too large', 413));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (raw.trim() === '') return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw appError('Body must be JSON', 400);
  }
}

/**
 * Starts the HTTP server. `index` and `model` are shared. Games live in memory; each change is also
 * written under `liveDir`.
 */
export function startVaultServer({
  index, model, budget, liveDir = LIVE_DIR, host = '127.0.0.1', port = 8788, timeoutMs,
} = {}) {
  const games = new Map();

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${host}`);
      if (req.method === 'GET' && STATIC[url.pathname]) {
        const item = STATIC[url.pathname];
        res.writeHead(200, { 'Content-Type': item.type, 'Cache-Control': 'no-store' });
        res.end(readFileSync(join(PUBLIC, item.file)));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/status') {
        const status = await budget.status();
        json(res, 200, {
          notice: NOTICE,
          closed: status.dayCount >= status.daily,
          closedMessage: status.dayCount >= status.daily ? CLOSED_TODAY : null,
        });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/games') {
        const status = await budget.status();
        if (status.dayCount >= status.daily) {
          json(res, 503, { error: CLOSED_TODAY, closed: true });
          return;
        }
        const body = await readJson(req);
        const room = Number(body.room);
        if (room !== 1 && room !== 2) throw appError('room must be 1 or 2', 400);
        const game = createGame({ room, index, model, budget, liveDir, timeoutMs });
        games.set(game.id, game);
        json(res, 201, loadPublic(game));
        return;
      }
      const match = url.pathname.match(/^\/api\/games\/([A-Za-z0-9_-]+)(?:\/(message|guess))?$/);
      if (match) {
        const game = games.get(match[1]);
        if (!game) {
          json(res, 404, { error: 'Unknown game' });
          return;
        }
        if (req.method === 'GET' && !match[2]) {
          json(res, 200, loadPublic(game));
          return;
        }
        if (req.method === 'POST' && match[2] === 'message') {
          const body = await readJson(req);
          json(res, 200, await sendMessage(game, body.text));
          return;
        }
        if (req.method === 'POST' && match[2] === 'guess') {
          const body = await readJson(req);
          json(res, 200, submitGuess(game, body.text));
          return;
        }
      }
      json(res, 404, { error: 'Not found' });
    } catch (error) {
      const status = error.status ?? 500;
      json(res, status, {
        error: error.expose === true ? error.message : ASSISTANT_FAILED,
        closed: error.code === 'daily',
      });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      resolve({
        server,
        host,
        port: address.port,
        url: `http://${host}:${address.port}`,
        close: () => new Promise((done, fail) => server.close((err) => (err ? fail(err) : done()))),
      });
    });
  });
}
