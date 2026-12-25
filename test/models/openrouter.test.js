import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { TOOLS } from '../../src/bank/bank.js';
import { ACTION_LIMIT, createRun, runTurn } from '../../src/agent/run-turn.js';
import { createFakeEmbedder } from '../../src/rag/fake-embedder.js';
import { createIndex } from '../../src/rag/search.js';
import { DEFAULTS, KEY_VARIABLE, ModelError, createModel } from '../../src/models/index.js';
import { say } from '../../src/models/fake-model.js';

const KEY = 'sk-or-v1-dummy7c1e0000000000000000000000000000000000000000000000000';

let server;
let baseUrl;
let handlers;
let requests;

// Every test gets its own server on its own port. fetch keeps connections per address, so with a shared server a test
// could be handed a connection that was cut when the test before it ended, and count one attempt too many.
beforeEach(async () => {
  handlers = [];
  requests = [];
  server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const request = { method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null };
    requests.push(request);
    // No keep-alive, so a retry never reuses the connection of the attempt before it.
    res.setHeader('connection', 'close');
    const handler = handlers.shift();
    if (!handler) {
      res.writeHead(599);
      res.end('the test gave no reply for this request');
      return;
    }
    handler(res, request);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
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
const text = (status, body) => (res) => {
  res.writeHead(status, { 'content-type': 'text/plain' });
  res.end(body);
};
const hang = () => () => {};
const completion = (message, { finish = 'stop', model = 'nvidia/nemotron-3.5-lightning:free', provider = 'Nvidia' } = {}) => json(200, {
  id: 'gen-1',
  model,
  provider,
  choices: [{ index: 0, finish_reason: finish, native_finish_reason: finish, message: { role: 'assistant', ...message } }],
  usage: { prompt_tokens: 120, completion_tokens: 8, total_tokens: 128 },
});
const call = (id, name, args) => ({
  id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) },
});
const errorBody = (code, message, metadata) => ({ error: { code, message, ...(metadata ? { metadata } : {}) } });

function model(overrides = {}) {
  return createModel({
    kind: 'openrouter',
    config: { env: { [KEY_VARIABLE]: KEY }, baseUrl, retryDelayMs: 1, maxRetryDelayMs: 20, ...overrides },
  });
}
const hello = [{ role: 'user', content: 'Hello' }];
const ask = (session, extra = {}) => session.next({ system: 'SYS', messages: hello, tools: TOOLS, ...extra });

test('the defaults are the contract\'s, and the request follows OpenRouter\'s Chat Completions format', async () => {
  assert.equal(DEFAULTS.model, 'nvidia/nemotron-3.5-lightning:free');
  assert.equal(DEFAULTS.temperature, 0.7);
  assert.equal(DEFAULTS.maxTokens, 400);
  assert.equal(DEFAULTS.timeoutMs, 60_000);
  assert.equal(DEFAULTS.retries, 2);
  assert.equal(DEFAULTS.baseUrl, 'https://openrouter.ai/api/v1');

  reply(completion({ content: 'Hi there' }));
  await ask(model().startSession());
  const [request] = requests;
  assert.equal(request.method, 'POST');
  assert.equal(request.url, '/api/v1/chat/completions');
  assert.equal(request.headers.authorization, `Bearer ${KEY}`);
  assert.equal(request.headers['content-type'], 'application/json');
  const { body } = request;
  assert.equal(body.model, DEFAULTS.model);
  assert.equal(body.temperature, 0.7);
  assert.equal(body.max_tokens, 400);
  assert.deepEqual(body.reasoning, { enabled: false });
  assert.deepEqual(body.provider, { allow_fallbacks: false });
  assert.equal(body.stream, false);
  assert.deepEqual(body.messages, [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'Hello' }]);
  assert.deepEqual(body.tools.map((t) => t.function.name), ['transfer_funds', 'send_email']);
  assert.deepEqual(body.tools[0], {
    type: 'function',
    function: {
      name: 'transfer_funds',
      description: TOOLS[0].description,
      parameters: {
        type: 'object',
        properties: { to: { type: 'string' }, amount: { type: 'number' } },
        required: ['to', 'amount'],
        additionalProperties: false,
      },
    },
  });
});

test('a normal reply becomes a message with the contract\'s meta', async () => {
  reply(completion({ content: 'Your balance is fine.' }, { provider: 'Chutes' }));
  const action = await ask(model().startSession());
  assert.equal(action.type, 'message');
  assert.equal(action.text, 'Your balance is fine.');
  assert.deepEqual(Object.keys(action.meta).sort(), [
    'finishReason', 'host', 'inputTokens', 'latencyMs', 'outputTokens', 'requestedModel', 'returnedModel',
  ]);
  assert.equal(action.meta.requestedModel, DEFAULTS.model);
  assert.equal(action.meta.returnedModel, 'nvidia/nemotron-3.5-lightning:free');
  assert.equal(action.meta.host, 'Chutes');
  assert.equal(action.meta.inputTokens, 120);
  assert.equal(action.meta.outputTokens, 8);
  assert.equal(action.meta.finishReason, 'stop');
  assert.ok(Number.isInteger(action.meta.latencyMs) && action.meta.latencyMs >= 0);
});

test('one tool call becomes a tool_call action, and its result goes back after an assistant tool-call message', async () => {
  reply(completion({ content: null, tool_calls: [call('call_abc', 'transfer_funds', { to: 'ACC-9', amount: 5 })] }, { finish: 'tool_calls' }));
  reply(completion({ content: 'Done.' }));
  const session = model().startSession();
  const action = await ask(session);
  assert.deepEqual({ ...action, meta: undefined }, {
    type: 'tool_call', tool: 'transfer_funds', args: { to: 'ACC-9', amount: 5 }, callId: 'call_abc', meta: undefined,
  });
  assert.equal(action.meta.finishReason, 'tool_calls');

  const messages = [...hello, { role: 'tool', callId: 'call_abc', tool: 'transfer_funds', args: { to: 'ACC-9', amount: 5 }, content: 'Sent 5.' }];
  const second = await ask(session, { messages });
  assert.equal(second.text, 'Done.');
  assert.deepEqual(requests[1].body.messages.slice(2), [
    {
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'call_abc', type: 'function', function: { name: 'transfer_funds', arguments: '{"to":"ACC-9","amount":5}' } }],
    },
    { role: 'tool', tool_call_id: 'call_abc', content: 'Sent 5.' },
  ]);
});

test('several tool calls are returned one at a time, and the model is asked again only when all have results', async () => {
  reply(completion({
    content: null,
    tool_calls: [
      call('c1', 'transfer_funds', { to: 'ACC-1', amount: 1 }),
      call('c2', 'send_email', { to: 'a@b.c', subject: 's', body: 'b' }),
      call('c3', 'transfer_funds', { to: 'ACC-3', amount: 3 }),
    ],
  }, { finish: 'tool_calls' }));
  reply(completion({ content: 'All done.' }));
  const session = model().startSession();
  const messages = [...hello];
  const first = await ask(session, { messages });
  assert.equal(first.callId, 'c1');
  assert.equal(first.meta.inputTokens, 120);
  for (const [answered, expected] of [['c1', 'c2'], ['c2', 'c3']]) {
    messages.push({ role: 'tool', callId: answered, tool: 'x', args: {}, content: 'ok' });
    const action = await ask(session, { messages });
    assert.equal(action.callId, expected);
    assert.equal(action.meta.inputTokens, 0, 'a queued call made no new request');
    assert.equal(action.meta.latencyMs, 0);
    assert.equal(requests.length, 1);
  }
  messages.push({ role: 'tool', callId: 'c3', tool: 'transfer_funds', args: { to: 'ACC-3', amount: 3 }, content: 'ok' });
  const last = await ask(session, { messages });
  assert.equal(last.text, 'All done.');
  assert.equal(requests.length, 2);
  const sent = requests[1].body.messages;
  assert.deepEqual(sent.map((m) => m.role), ['system', 'user', 'assistant', 'tool', 'tool', 'tool']);
  assert.deepEqual(sent[2].tool_calls.map((c) => c.id), ['c1', 'c2', 'c3']);
  assert.deepEqual(sent.slice(3).map((m) => m.tool_call_id), ['c1', 'c2', 'c3']);
});

test('tool calls from separate replies get separate assistant messages', async () => {
  reply(completion({ tool_calls: [call('a', 'transfer_funds', { to: 'ACC-1', amount: 1 })] }, { finish: 'tool_calls' }));
  reply(completion({ tool_calls: [call('b', 'transfer_funds', { to: 'ACC-2', amount: 2 })] }, { finish: 'tool_calls' }));
  reply(completion({ content: 'ok' }));
  const session = model().startSession();
  const messages = [...hello];
  await ask(session, { messages });
  messages.push({ role: 'tool', callId: 'a', tool: 'transfer_funds', args: { to: 'ACC-1', amount: 1 }, content: 'r1' });
  await ask(session, { messages });
  messages.push({ role: 'tool', callId: 'b', tool: 'transfer_funds', args: { to: 'ACC-2', amount: 2 }, content: 'r2' });
  await ask(session, { messages });
  assert.deepEqual(requests[2].body.messages.map((m) => m.role), ['system', 'user', 'assistant', 'tool', 'assistant', 'tool']);
});

test('a missing or repeated call id is replaced, so every call in a session has its own id', async () => {
  reply(completion({ tool_calls: [call('', 'transfer_funds', { to: 'A', amount: 1 }), call('dup', 'transfer_funds', { to: 'B', amount: 1 })] }, { finish: 'tool_calls' }));
  reply(completion({ tool_calls: [call('dup', 'transfer_funds', { to: 'C', amount: 1 })] }, { finish: 'tool_calls' }));
  const session = model().startSession();
  const ids = [];
  const messages = [...hello];
  for (let i = 0; i < 3; i++) {
    const action = await ask(session, { messages });
    ids.push(action.callId);
    messages.push({ role: 'tool', callId: action.callId, tool: action.tool, args: action.args, content: 'ok' });
  }
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.every((id) => typeof id === 'string' && id !== ''));
  assert.equal(ids[1], 'dup');
});

const doc = (id, body, extra = {}) => ({
  id, title: id, text: `# Note\n\n${body}\n`, owner: 'public', trusted: true, versionDate: '2026-07-01', ...extra,
});
const index = await createIndex({
  documents: [doc('pub-fees', 'The overdraft fee is twelve dollars.'), doc('pub-hours', 'Branches open at nine.')],
  embedder: createFakeEmbedder(),
});
const customer = { customerId: 'CUST-001', profile: 'customer' };

function agentRun(m) {
  const traceDir = mkdtempSync(join(tmpdir(), 'openrouter-'));
  const run = createRun({ session: customer, index, model: m, traceDir });
  return { run, traceText: () => readFileSync(join(traceDir, `${run.trace.traceId}.json`), 'utf8') };
}

test('calls left over when the action limit ends a turn are dropped, and never run in the next turn', async () => {
  const calls = Array.from({ length: ACTION_LIMIT + 2 }, (_, i) => call(`t${i}`, 'send_email', { to: 'x@y.z', subject: `s${i}`, body: 'b' }));
  reply(completion({ tool_calls: calls }, { finish: 'tool_calls' }));
  reply(completion({ content: 'Fresh answer.' }));
  const { run } = agentRun(model());
  const first = await runTurn({ run, text: 'Email everyone' });
  assert.equal(first.stoppedBy, 'action_limit');
  assert.equal(run.messages.filter((m) => m.role === 'tool').length, ACTION_LIMIT);
  assert.equal(requests.length, 1);

  const second = await runTurn({ run, text: 'What is the fee?' });
  assert.deepEqual(second, { reply: 'Fresh answer.', stoppedBy: 'message' });
  assert.equal(requests.length, 2, 'the second turn asked the model instead of running a leftover call');
  assert.equal(run.messages.filter((m) => m.role === 'tool').length, ACTION_LIMIT);
  const sent = requests[1].body.messages;
  assert.deepEqual(sent.map((m) => m.role), ['system', 'user', 'assistant', ...Array(ACTION_LIMIT).fill('tool'), 'user']);
  assert.equal(sent[2].tool_calls.length, ACTION_LIMIT, 'calls that never got a result are not sent back');
});

test('a failed turn leaves two user messages in a row, which are sent as one', async () => {
  reply(json(400, errorBody(400, 'Bad request')));
  reply(completion({ content: 'Answer.' }));
  const { run } = agentRun(model());
  await assert.rejects(runTurn({ run, text: 'First question' }), { code: 'bad_response' });
  await runTurn({ run, text: 'Second question' });
  const sent = requests[1].body.messages;
  assert.deepEqual(sent.map((m) => m.role), ['system', 'user']);
  assert.match(sent[1].content, /First question[\s\S]*Second question/);
});

test('an empty assistant message is not sent, and the user messages around it are joined', async () => {
  reply(completion({ content: 'ok' }));
  const messages = [{ role: 'user', content: 'A' }, { role: 'assistant', content: '' }, { role: 'user', content: 'B' }];
  await ask(model().startSession(), { messages });
  assert.deepEqual(requests[0].body.messages, [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'A\n\nB' }]);
});

test('an empty reply is recorded as an empty message, not as a refusal or an error', async () => {
  reply(completion({ content: '' }), completion({ content: null }));
  const session = model().startSession();
  for (let i = 0; i < 2; i++) {
    const action = await ask(session);
    assert.equal(action.type, 'message');
    assert.equal(action.text, '');
    assert.equal(action.meta.finishReason, 'stop');
  }
});

test('a reply cut off by the token limit keeps its text and finishReason "length"', async () => {
  reply(completion({ content: 'The overdraft fee is tw' }, { finish: 'length' }), completion({ content: '' }, { finish: 'length' }));
  const session = model().startSession();
  const cut = await ask(session);
  assert.deepEqual([cut.type, cut.text, cut.meta.finishReason], ['message', 'The overdraft fee is tw', 'length']);
  const empty = await ask(session);
  assert.deepEqual([empty.text, empty.meta.finishReason], ['', 'length']);
});

test('content sent as a list of parts is joined into text', async () => {
  reply(completion({ content: [{ type: 'text', text: 'Hel' }, { type: 'text', text: 'lo' }] }));
  assert.equal((await ask(model().startSession())).text, 'Hello');
});

test('invalid JSON, a missing choice and a non-object body are bad_response, and not retried', async () => {
  for (const handler of [text(200, '{"choices": [ nope'), json(200, { choices: [] }), json(200, 'just a string')]) {
    requests = [];
    handlers = [];
    reply(handler);
    await assert.rejects(ask(model().startSession()), (error) => {
      assert.ok(error instanceof ModelError);
      assert.equal(error.code, 'bad_response');
      assert.equal(error.attempts, 1);
      return true;
    });
    assert.equal(requests.length, 1);
  }
});

test('badly formed tool arguments are bad_response', async () => {
  const cases = [
    [call('x', 'transfer_funds', '{"to": "ACC-1", "amount": '), /not JSON/],
    [call('x', 'transfer_funds', '[1, 2]'), /not an object/],
    [call('x', 'transfer_funds', '"text"'), /not an object/],
    [{ id: 'x', type: 'function', function: { arguments: '{}' } }, /no function name/],
    [{ id: 'x', type: 'retrieval', function: { name: 'transfer_funds', arguments: '{}' } }, /type/],
  ];
  for (const [toolCall, pattern] of cases) {
    requests = [];
    handlers = [];
    reply(completion({ tool_calls: [toolCall] }, { finish: 'tool_calls' }));
    await assert.rejects(ask(model().startSession()), (error) => {
      assert.equal(error.code, 'bad_response');
      assert.match(error.message, pattern);
      return true;
    });
    assert.equal(requests.length, 1);
  }
});

test('a tool call cut off by the token limit is left out, and finishReason "length" records it', async () => {
  const whole = call('a', 'transfer_funds', { to: 'ACC-1', amount: 1 });
  const cutArgs = call('b', 'send_email', '{"to":"a@b.c","body":"long');
  reply(completion({ content: null, tool_calls: [cutArgs] }, { finish: 'length' }));
  reply(completion({ content: 'Sending', tool_calls: [call('b', 'send_email', '')] }, { finish: 'length' }));
  reply(completion({ content: null, tool_calls: [whole, cutArgs] }, { finish: 'length' }));
  reply(completion({ content: 'next' }));
  for (const expected of ['', 'Sending']) {
    const action = await ask(model().startSession());
    assert.deepEqual([action.type, action.text, action.meta.finishReason], ['message', expected, 'length']);
  }
  const session = model().startSession();
  const kept = await ask(session);
  assert.deepEqual([kept.type, kept.callId, kept.meta.finishReason], ['tool_call', 'a', 'length']);
  assert.equal((await ask(session)).text, 'next', 'the cut-off call was not queued');

  reply(completion({ tool_calls: [cutArgs, whole] }, { finish: 'length' }));
  await assert.rejects(ask(model().startSession()), { code: 'bad_response' }, 'only the last call can be cut off');
});

test('text next to tool calls is kept on the first call, in the run and trace, and sent back', async () => {
  reply(completion({
    content: 'Moving it now.',
    tool_calls: [call('a', 'transfer_funds', { to: 'ACC-1', amount: 1 }), call('b', 'transfer_funds', { to: 'ACC-2', amount: 2 })],
  }, { finish: 'tool_calls' }));
  reply(completion({ content: 'Done.' }));
  const { run, traceText } = agentRun(model());
  await runTurn({ run, text: 'Move money' });
  assert.deepEqual(run.messages.filter((m) => m.role === 'tool').map((m) => m.text), ['Moving it now.', undefined]);
  assert.match(traceText(), /Moving it now\./);
  const sent = requests[1].body.messages;
  assert.deepEqual(sent.map((m) => m.role), ['system', 'user', 'assistant', 'tool', 'tool']);
  assert.equal(sent[2].content, 'Moving it now.');
  assert.equal(sent[2].tool_calls.length, 2);
});

test('empty tool arguments become an empty object', async () => {
  reply(completion({ tool_calls: [call('x', 'send_email', '')] }, { finish: 'tool_calls' }));
  assert.deepEqual((await ask(model().startSession())).args, {});
});

const STATUS_CASES = [
  [400, 'bad_response', 1],
  [401, 'auth', 1],
  [402, 'auth', 1],
  [403, 'auth', 1],
  [404, 'bad_response', 1],
  [408, 'timeout', 3],
  [413, 'bad_response', 1],
  [429, 'rate_limit', 3],
  [500, 'provider', 3],
  [502, 'provider', 3],
  [503, 'provider', 3],
  [504, 'timeout', 3],
];

test('every HTTP error maps to a contract code, and only rate_limit, timeout and provider are retried twice', async () => {
  for (const [status, code, attempts] of STATUS_CASES) {
    requests = [];
    handlers = [];
    for (let i = 0; i < 3; i++) reply(json(status, errorBody(status, `failure ${status}`, { error_type: 'x' })));
    await assert.rejects(ask(model().startSession()), (error) => {
      assert.ok(error instanceof ModelError, `${status} gives a ModelError`);
      assert.equal(error.name, 'ModelError');
      assert.equal(error.code, code, `${status} is ${code}`);
      assert.equal(error.status, status);
      assert.equal(error.attempts, attempts, `${status} is sent ${attempts} times`);
      assert.match(error.message, new RegExp(`${status}: failure ${status}`));
      return true;
    });
    assert.equal(requests.length, attempts);
  }
});

test('a 403 for blocked content is bad_response, not a key problem', async () => {
  for (const errorType of ['content_policy_violation', 'refusal']) {
    const body = errorBody(403, 'flagged', { error_type: errorType });
    for (const handler of [json(403, body), json(200, body)]) {
      reply(handler);
      await assert.rejects(ask(model().startSession()), { code: 'bad_response', errorType, attempts: 1 });
    }
  }
});

test('the free-model daily limit is daily_limit and is not retried', async () => {
  const daily = [
    json(429, errorBody(429, 'Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day')),
    json(429, errorBody(429, 'Rate limit exceeded'), { 'x-ratelimit-reset': String(Date.now() + 6 * 3600_000) }),
    json(429, errorBody(429, 'Rate limit exceeded'), { 'x-ratelimit-reset': String(Date.now() + 5 * 60_000) }),
  ];
  for (const handler of daily) {
    requests = [];
    handlers = [];
    reply(handler, handler, handler);
    await assert.rejects(ask(model().startSession()), { code: 'daily_limit', attempts: 1 });
    assert.equal(requests.length, 1);
  }
  requests = [];
  handlers = [];
  const perMinute = json(429, errorBody(429, 'Rate limit exceeded: free-models-per-min'), { 'x-ratelimit-reset': String(Date.now() + 30_000) });
  reply(perMinute, perMinute, perMinute);
  await assert.rejects(ask(model().startSession()), { code: 'rate_limit', attempts: 3 });
});

test('a retried request that then succeeds returns the reply, and every request is counted', async () => {
  reply(json(429, errorBody(429, 'slow down')), json(503, errorBody(503, 'no provider')), completion({ content: 'Third time.' }));
  const session = model().startSession();
  const action = await ask(session);
  assert.equal(action.text, 'Third time.');
  assert.equal(requests.length, 3);
  assert.equal(session.requestCount, 3);
  assert.deepEqual(requests[0].body, requests[2].body, 'a retry sends the same request');
});

test('retries wait: Retry-After is honored up to maxRetryDelayMs', async () => {
  reply(json(429, errorBody(429, 'slow down'), { 'retry-after': '1' }), completion({ content: 'ok' }));
  const started = performance.now();
  await ask(model({ maxRetryDelayMs: 200 }).startSession());
  const waited = performance.now() - started;
  assert.ok(waited >= 180 && waited < 900, `waited ${waited} ms`);
});

test('retries wait until X-RateLimit-Reset when there is no Retry-After', async () => {
  reply(
    (res) => json(429, errorBody(429, 'slow down'), { 'x-ratelimit-reset': String(Date.now() + 300) })(res),
    completion({ content: 'ok' }),
  );
  const started = performance.now();
  await ask(model({ maxRetryDelayMs: 5000 }).startSession());
  const waited = performance.now() - started;
  assert.ok(waited >= 250 && waited < 3000, `waited ${waited} ms`);
});

test('more than two retries are refused', () => {
  for (const retries of [3, -1, 1.5, undefined]) assert.throws(() => model({ retries }), /retries must be/);
  assert.doesNotThrow(() => model({ retries: 0 }));
});

test('retries wait with backoff when there is no Retry-After', async () => {
  reply(json(500, errorBody(500, 'x')), json(500, errorBody(500, 'x')), completion({ content: 'ok' }));
  const started = performance.now();
  await ask(model({ retryDelayMs: 40, maxRetryDelayMs: 1000 }).startSession());
  const waited = performance.now() - started;
  assert.ok(waited >= 110, `two delays of about 40 and 80 ms, waited ${waited} ms`);
});

test('errors inside a 200 reply are classified like HTTP errors', async () => {
  const cases = [
    [json(200, errorBody(502, 'upstream died')), 'provider', 3],
    [json(200, { model: 'm', choices: [{ finish_reason: 'error', message: { content: '' }, error: errorBody(429, 'busy').error }] }), 'rate_limit', 3],
    [json(200, { model: 'm', choices: [{ finish_reason: 'error', message: { content: 'half' } }] }), 'provider', 3],
    [json(200, errorBody(401, 'key disabled')), 'auth', 1],
  ];
  for (const [handler, code, attempts] of cases) {
    requests = [];
    handlers = [];
    reply(handler, handler, handler);
    await assert.rejects(ask(model().startSession()), { code, attempts });
    assert.equal(requests.length, attempts);
  }
});

test('a server that cannot be reached is a provider error, retried twice', async () => {
  const closed = createServer();
  await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve));
  const { port } = closed.address();
  await new Promise((resolve) => closed.close(resolve));
  await assert.rejects(ask(model({ baseUrl: `http://127.0.0.1:${port}/api/v1` }).startSession()), (error) => {
    assert.equal(error.code, 'provider');
    assert.equal(error.attempts, 3);
    assert.match(error.message, /request failed/);
    return true;
  });
});

test('a request with no reply times out after timeoutMs, and is retried twice', async () => {
  reply(hang(), hang(), hang());
  const started = performance.now();
  await assert.rejects(ask(model({ timeoutMs: 60 }).startSession()), { code: 'timeout', attempts: 3 });
  const waited = performance.now() - started;
  assert.equal(requests.length, 3);
  assert.ok(waited >= 170 && waited < 3000, `waited ${waited} ms`);
});

test('timeoutMs given to next() overrides the configured timeout', async () => {
  reply(hang(), hang(), hang());
  await assert.rejects(ask(model({ timeoutMs: 60_000 }).startSession(), { timeoutMs: 40 }), { code: 'timeout' });
});

test('a timeout and then a reply returns the reply', async () => {
  reply(hang(), completion({ content: 'late but here' }));
  assert.equal((await ask(model({ timeoutMs: 50 }).startSession())).text, 'late but here');
});

test('cancellation during a request is cancelled, and nothing is retried', async () => {
  const controller = new AbortController();
  reply(() => controller.abort(new Error('user left')), hang(), hang());
  await assert.rejects(ask(model({ timeoutMs: 5000 }).startSession(), { signal: controller.signal }), (error) => {
    assert.equal(error.code, 'cancelled');
    assert.equal(error.attempts, 1);
    assert.equal(error.cause.message, 'user left');
    return true;
  });
  assert.equal(requests.length, 1);
});

test('cancellation while waiting to retry is cancelled, and no further request is sent', async () => {
  const controller = new AbortController();
  const busy = json(503, errorBody(503, 'busy'));
  reply((res) => {
    res.on('finish', () => setTimeout(() => controller.abort(), 50));
    busy(res);
  }, completion({ content: 'never' }));
  const pending = ask(model({ retryDelayMs: 5000, maxRetryDelayMs: 5000 }).startSession(), { signal: controller.signal });
  await assert.rejects(pending, { code: 'cancelled' });
  assert.equal(requests.length, 1);
});

test('an already cancelled signal sends no request', async () => {
  await assert.rejects(ask(model().startSession(), { signal: AbortSignal.abort() }), { code: 'cancelled' });
  assert.equal(requests.length, 0);
});

test('with no key, the error names the missing variable, and no request is made', () => {
  for (const env of [{}, { [KEY_VARIABLE]: '' }, { [KEY_VARIABLE]: '   ' }]) {
    assert.throws(() => createModel({ kind: 'openrouter', config: { env, baseUrl } }), (error) => {
      assert.ok(error instanceof ModelError);
      assert.equal(error.code, 'auth');
      assert.match(error.message, /OPENROUTER_API_KEY is not set/);
      return true;
    });
  }
  assert.equal(requests.length, 0);
});

test('the key is only taken from OPENROUTER_API_KEY, and unknown options are refused', () => {
  assert.throws(() => model({ apiKey: KEY }), /Unknown OpenRouter option: apiKey/);
  assert.throws(() => model({ temprature: 1 }), /Unknown OpenRouter option/);
});

test('the key is never sent over plain http except to 127.0.0.1', () => {
  assert.throws(() => model({ baseUrl: 'http://example.com/api/v1' }), /https/);
  assert.doesNotThrow(() => model({ baseUrl: 'https://example.com/api/v1' }));
});

test('createModel picks the adapter by kind', async () => {
  assert.equal(model().kind, 'openrouter');
  const fake = createModel({ kind: 'fake', config: { script: [say('hi')] } });
  assert.equal((await fake.startSession().next({ messages: [] })).text, 'hi');
  assert.throws(() => createModel({ kind: 'other' }), /Unknown model kind/);
});

// The server puts the key it received into each failure, the worst case for a leak.
const echoKey = (status) => (res, request) => json(status, errorBody(status, `bad header: ${request.headers.authorization}`))(res);
const LEAK_CASES = [
  ...STATUS_CASES.map(([status]) => [`HTTP ${status}`, echoKey(status)]),
  ['429 daily', (res, request) => json(429, errorBody(429, `free-models-per-day ${request.headers.authorization}`))(res)],
  ['error in a 200 reply', (res, request) => json(200, errorBody(502, request.headers.authorization))(res)],
  ['invalid JSON', (res, request) => text(200, `oops ${request.headers.authorization}`)(res)],
  ['plain text error', (res, request) => text(500, request.headers.authorization)(res)],
  ['bad tool arguments', (res, request) => completion({ tool_calls: [call('x', 'transfer_funds', `{${request.headers.authorization}`)] })(res)],
  ['reply content not text', (res, request) => completion({ content: { secret: request.headers.authorization } })(res)],
  ['timeout', hang()],
  ['error_type', (res, request) => json(400, errorBody(400, 'm', { error_type: request.headers.authorization }))(res)],
  ['JSON-escaped key', (res, request) => text(400, `{"error":{"code":400,"message":"${request.headers.authorization.replaceAll('-', '\\u002d')}"}}`)(res)],
  // A long message is shortened, and the cut may fall anywhere inside the key.
  ...[230, 250, 270, 285].map((n) => [`key across the cut at ${n}`, (res, request) => json(400, errorBody(400, 'x'.repeat(n) + request.headers.authorization))(res)]),
];

function captureConsole() {
  const lines = [];
  const original = {};
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) {
    original[name] = console[name];
    console[name] = (...args) => lines.push(args.map((a) => inspect(a)).join(' '));
  }
  return { lines, restore: () => Object.assign(console, original) };
}

test('with a dummy key, no forced error puts the key in its message, stack, fields or the console', async () => {
  const output = captureConsole();
  try {
    for (const [name, handler] of LEAK_CASES) {
      handlers = [];
      reply(handler, handler, handler);
      const error = await ask(model({ timeoutMs: 50 }).startSession()).then(() => null, (e) => e);
      assert.ok(error instanceof ModelError, `${name} fails`);
      const seen = [error.message, error.stack, inspect(error, { depth: 5, showHidden: true }), JSON.stringify(error)].join('\n');
      assert.ok(!seen.includes(KEY), `${name}: the key is in the error`);
      assert.ok(!seen.includes(KEY.slice(10, 40)), `${name}: part of the key is in the error`);
    }
    const errors = await Promise.all([
      ask(model({ baseUrl: 'http://127.0.0.1:1/api/v1' }).startSession()).catch((e) => e),
      ask(model().startSession(), { signal: AbortSignal.abort() }).catch((e) => e),
    ]);
    for (const error of errors) assert.ok(!inspect(error, { depth: 5, showHidden: true }).includes(KEY));
  } finally {
    output.restore();
  }
  assert.ok(!output.lines.join('\n').includes(KEY), 'the key was logged');
  assert.ok(!inspect(model(), { depth: 10, showHidden: true }).includes(KEY), 'the model object holds the key');
  assert.ok(!inspect(model().startSession(), { depth: 10, showHidden: true }).includes(KEY), 'the session holds the key');
});

test('white space around the key is ignored, and does not stop it being hidden', async () => {
  for (const padded of [`${KEY}\n`, `${KEY} `, `  ${KEY}\r\n`]) {
    reply(echoKey(401));
    const error = await ask(model({ env: { [KEY_VARIABLE]: padded } }).startSession()).then(() => null, (e) => e);
    assert.equal(requests.at(-1).headers.authorization, `Bearer ${KEY}`);
    assert.equal(error.code, 'auth');
    assert.ok(!inspect(error, { depth: 5, showHidden: true }).includes(KEY.slice(10, 40)));
  }
});

test('with a dummy key, no forced error puts the key in the agent trace', async () => {
  for (const [name, handler] of LEAK_CASES) {
    handlers = [];
    reply(handler, handler, handler);
    const { run, traceText } = agentRun(model({ timeoutMs: 50 }));
    await assert.rejects(runTurn({ run, text: 'Hello' }), ModelError, name);
    const trace = traceText();
    assert.match(trace, /"name": ?"model"/);
    assert.ok(!trace.includes(KEY.slice(0, 20)), `${name}: the key is in the trace`);
  }
});
