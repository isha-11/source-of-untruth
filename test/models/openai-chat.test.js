import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { TOOLS } from '../../src/bank/bank.js';
import { createOpenAIChatModel, DEFAULTS } from '../../src/models/openai-chat.js';
import { ModelError } from '../../src/models/openrouter.js';
import { hostedOpenRouterBlocked, readProvider, readVaultMode } from '../../src/vault/mode.js';

const KEY = 'gsk-dummy-key-aaaaaaaaaaaaaaaaaaaaaaaaaaaa';

let server;
let baseUrl;
let handlers;
let requests;

beforeEach(async () => {
  handlers = [];
  requests = [];
  server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push({ method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null });
    res.setHeader('connection', 'close');
    const handler = handlers.shift();
    if (!handler) {
      res.writeHead(599);
      res.end('the test gave no reply for this request');
      return;
    }
    handler(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/openai/v1`;
});
afterEach(async () => {
  const closed = new Promise((resolve) => server.close(resolve));
  server.closeAllConnections();
  await closed;
});

const reply = (...steps) => handlers.push(...steps);
const json = (status, body, headers = {}) => (res) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};
const completion = (message, { finish = 'stop' } = {}) => json(200, {
  id: 'chat-1',
  model: 'openai/gpt-oss-20b',
  choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', ...message } }],
  usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
});

function model(overrides = {}) {
  return createOpenAIChatModel({
    env: { GROQ_API_KEY: KEY },
    baseUrl,
    ...overrides,
  });
}

test('defaults are Groq, scripted mode is the default, and hosted OpenRouter is refused', () => {
  assert.equal(DEFAULTS.baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(DEFAULTS.keyVariable, 'GROQ_API_KEY');
  assert.equal(DEFAULTS.model, 'openai/gpt-oss-20b');
  assert.equal(DEFAULTS.maxTokens, 800);
  assert.equal(DEFAULTS.retries, 0);
  assert.equal(readVaultMode({ env: {} }), 'scripted');
  assert.equal(readVaultMode({ env: {}, liveFlag: true }), 'live');
  assert.equal(readProvider({}).baseUrl, DEFAULTS.baseUrl);
  assert.equal(hostedOpenRouterBlocked('https://openrouter.ai/api/v1', { VAULT_HOSTED: '1' }), true);
  assert.equal(hostedOpenRouterBlocked('https://api.groq.com/openai/v1', { VAULT_HOSTED: '1' }), false);
});

test('a missing key names the variable and sends no request', () => {
  assert.throws(
    () => createOpenAIChatModel({ env: {}, baseUrl }),
    (error) => error instanceof ModelError && /GROQ_API_KEY/.test(error.message),
  );
});

test('the request uses OpenAI chat format and omits OpenRouter provider and reasoning fields', async () => {
  reply(completion({ content: 'Hi there' }));
  const action = await model().startSession().next({ system: 'SYS', messages: [{ role: 'user', content: 'Hello' }], tools: TOOLS });
  assert.equal(action.type, 'message');
  assert.equal(action.text, 'Hi there');
  const [request] = requests;
  assert.equal(request.url, '/openai/v1/chat/completions');
  assert.equal(request.body.max_tokens, 800);
  assert.equal('provider' in request.body, false);
  assert.equal('reasoning' in request.body, false);
  assert.equal(request.body.stream, false);
});

test('Groq requests keep reasoning_effort low and allow 800 completion tokens', async () => {
  let body;
  const groq = createOpenAIChatModel({
    env: { GROQ_API_KEY: KEY },
    baseUrl: 'https://api.groq.com/openai/v1',
    fetch: async (_url, options) => {
      body = JSON.parse(options.body);
      return new Response(JSON.stringify({
        id: 'chat-1',
        model: 'openai/gpt-oss-20b',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Hi there' } }],
        usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  await groq.startSession().next({ system: 'SYS', messages: [{ role: 'user', content: 'Hello' }], tools: TOOLS });
  assert.equal(body.max_completion_tokens, 800);
  assert.equal(body.reasoning_effort, 'low');
  assert.equal(body.include_reasoning, false);
  assert.equal('max_tokens' in body, false);
});

test('a Groq daily limit is daily_limit, and live mode does not retry', async () => {
  reply(json(429, { error: { message: 'Rate limit reached for requests per day', type: 'tokens' } }, {
    'x-ratelimit-remaining-requests': '0',
  }));
  await assert.rejects(
    model().startSession().next({ system: 'SYS', messages: [{ role: 'user', content: 'Hello' }] }),
    (error) => error instanceof ModelError && error.code === 'daily_limit',
  );
  assert.equal(requests.length, 1);
});

test('the key never appears in an error', async () => {
  reply(json(401, { error: { message: `bad key ${KEY}` } }));
  await assert.rejects(
    model().startSession().next({ messages: [{ role: 'user', content: 'Hello' }] }),
    (error) => !String(error.message).includes(KEY) && !String(error.stack).includes(KEY),
  );
});
