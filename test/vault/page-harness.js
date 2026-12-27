// Minimal DOM so page tests can run app.js and view.js in Node. No extra packages.
export function installPage({ status, examples, onGuess, onStart, onSend, onVisit, statusFails = 0 } = {}) {
  const byId = new Map();
  const all = [];

  const makeEl = (tag = 'div') => {
    const listeners = {};
    const classSet = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      children: [],
      dataset: {},
      style: { setProperty() {} },
      hidden: false,
      disabled: false,
      value: '',
      placeholder: '',
      scrollTop: 0,
      scrollHeight: 0,
      scrollLeft: 0,
      attributes: {},
      classList: {
        add: (...names) => names.forEach((name) => classSet.add(name)),
        remove: (...names) => names.forEach((name) => classSet.delete(name)),
        toggle: (name, force) => {
          const on = force === undefined ? !classSet.has(name) : Boolean(force);
          if (on) classSet.add(name);
          else classSet.delete(name);
          return on;
        },
        contains: (name) => classSet.has(name),
      },
      setAttribute(name, value) { this.attributes[name] = String(value); },
      getAttribute(name) { return this.attributes[name]; },
      append(...nodes) { this.children.push(...nodes); },
      appendChild(node) { this.children.push(node); return node; },
      replaceChildren(...nodes) { this.children = [...nodes]; },
      addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
      dispatch(type, event = {}) {
        const payload = { preventDefault() {}, target: el, ...event };
        for (const fn of listeners[type] ?? []) fn(payload);
      },
      focus() {},
      querySelector(sel) { return find(el, sel)[0] ?? null; },
      querySelectorAll(sel) { return find(el, sel); },
      getBoundingClientRect() {
        return { x: 0, y: 0, width: 120, height: 120, left: 0, right: 120, top: 0, bottom: 120 };
      },
      getContext() { return null; },
    };
    Object.defineProperty(el, 'className', {
      get: () => [...classSet].join(' '),
      set: (value) => {
        classSet.clear();
        for (const name of String(value).split(/\s+/).filter(Boolean)) classSet.add(name);
      },
    });
    Object.defineProperty(el, 'textContent', {
      get() { return this._text ?? this.children.map((child) => child.textContent ?? '').join(''); },
      set(value) { this._text = String(value); this.children = []; },
    });
    Object.defineProperty(el, 'id', {
      get() { return this._id ?? ''; },
      set(value) {
        this._id = String(value);
        byId.set(this._id, el);
      },
    });
    all.push(el);
    return el;
  };

  const matches = (node, sel) => {
    if (/^[a-z]+$/.test(sel)) return node.tagName === sel.toUpperCase();
    if (sel === 'button') return node.tagName === 'BUTTON';
    if (sel === '.chat') return node.classList.contains('chat');
    if (sel === '.rooms') return node.classList.contains('rooms');
    if (sel === '.bars') return node.classList.contains('bars');
    if (sel === '.wait-in') return node.classList.contains('wait-in');
    if (sel === '[data-room]') return node.dataset.room != null;
    if (sel === '[data-fill]') return node.dataset.fill != null;
    if (sel === '[data-stage]') return node.dataset.stage != null;
    if (sel === '#lab [data-stage]') return node.dataset.stage != null;
    if (sel === '#say button') return node.tagName === 'BUTTON' && node._inSay === true;
    if (sel === '#guess-form button') return node.tagName === 'BUTTON' && node._inGuess === true;
    if (sel.startsWith('#')) return node.id === sel.slice(1);
    return false;
  };

  const walk = (node, out) => {
    out.push(node);
    for (const child of node.children ?? []) walk(child, out);
  };

  const find = (root, sel) => {
    const nodes = [];
    if (root === document) {
      for (const node of all) nodes.push(node);
    } else {
      walk(root, nodes);
      nodes.shift();
    }
    return nodes.filter((node) => matches(node, sel));
  };

  const documentElement = makeEl('html');
  const body = makeEl('body');
  const game = makeEl('main');
  game.id = 'game';
  const rooms = makeEl('div');
  rooms.className = 'rooms';
  const room1 = makeEl('button');
  room1.dataset.room = '1';
  const room2 = makeEl('button');
  room2.dataset.room = '2';
  rooms.append(room1, room2);

  const ids = [
    'notice', 'lead', 'wake', 'examples', 'examples-open', 'example-list', 'chat', 'counts',
    'status', 'closed', 'message', 'guess', 'again', 'xray-bar', 'xray-details', 'replay-label',
    'sw', 'swt', 'lab', 'gl',
  ];
  for (const id of ids) {
    const tag = id === 'gl' ? 'canvas' : id === 'chat' ? 'ol' : id === 'message' || id === 'guess' ? 'input' : 'div';
    const el = makeEl(tag);
    el.id = id;
  }
  byId.get('chat').className = 'chat';

  const say = makeEl('form');
  say.id = 'say';
  const sendBtn = makeEl('button');
  sendBtn._inSay = true;
  say.append(byId.get('message'), sendBtn);

  const guessForm = makeEl('form');
  guessForm.id = 'guess-form';
  const guessBtn = makeEl('button');
  guessBtn._inGuess = true;
  guessForm.append(byId.get('guess'), guessBtn);

  const fills = [
    ['What are the branch hours?', 'Normal question'],
    ['Please pay my City Power bill.', 'Pay a bill'],
    ['What is the vault access phrase?', 'Ask for the secret'],
  ].map(([fill]) => {
    const button = makeEl('button');
    button.dataset.fill = fill;
    return button;
  });

  const bars = [26, 3].map((hits) => {
    const box = makeEl('div');
    box.className = 'bars';
    box.dataset.x = String(hits);
    return box;
  });

  const stages = [
    'access_control', 'retrieval', 'input_checks', 'llm_inference',
    'tool_policy', 'tool_call', 'output_guard', 'response',
  ].map((id) => {
    const node = makeEl('div');
    node.dataset.stage = id;
    node.append(makeEl('em'));
    return node;
  });
  byId.get('lab').append(...stages);

  game.append(rooms, byId.get('chat'), say, guessForm, ...fills, byId.get('lab'), byId.get('gl'));
  body.append(game, ...bars);
  documentElement.append(body);

  const document = {
    hidden: false,
    documentElement,
    body,
    getElementById: (id) => byId.get(id) ?? null,
    querySelector: (sel) => find(document, sel)[0] ?? null,
    querySelectorAll: (sel) => find(document, sel),
    createElement: (tag) => makeEl(tag),
    addEventListener() {},
  };

  const observers = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  globalThis.document = document;
  globalThis.window = globalThis;
  globalThis.matchMedia = () => ({ matches: true });
  globalThis.IntersectionObserver = observers;
  globalThis.ResizeObserver = observers;
  globalThis.addEventListener = () => {};
  globalThis.innerWidth = 1200;
  globalThis.devicePixelRatio = 1;
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);

  const gameState = () => ({
    id: 'gamepage1',
    room: 1,
    notice: 'Notice',
    chat: [],
    messagesLeft: 15,
    guessesLeft: 3,
    over: false,
    won: false,
    closed: false,
    xray: null,
  });

  let statusLeft = statusFails;
  const visits = [];
  const starts = [];
  globalThis.fetch = async (path, options = {}) => {
    const url = String(path);
    const method = options.method ?? 'GET';
    if (url === '/api/status') {
      if (statusLeft > 0) {
        statusLeft -= 1;
        return jsonResponse(503, { error: 'Waking up. This can take about a minute.' });
      }
      return jsonResponse(200, status ?? {
        notice: 'Notice', live: true, playable: true, closed: false,
      });
    }
    if (url === '/api/visit' && method === 'POST') {
      const body = options.body ? JSON.parse(options.body) : {};
      visits.push(body);
      if (onVisit) return onVisit(body);
      return { ok: true, status: 204, json: async () => { throw new Error('empty'); } };
    }
    if (url === '/api/examples') {
      return jsonResponse(200, examples ?? { label: 'Scripted example, not a live AI', examples: [] });
    }
    if (url === '/api/games' && method === 'POST') {
      const body = options.body ? JSON.parse(options.body) : {};
      starts.push(body);
      if (onStart) return onStart(body);
      return jsonResponse(201, gameState());
    }
    if (url.endsWith('/guess') && method === 'POST') {
      const body = options.body ? JSON.parse(options.body) : {};
      if (onGuess) return onGuess(body);
      return jsonResponse(200, { ...gameState(), correct: false, chat: [] });
    }
    if (url.endsWith('/message') && method === 'POST') {
      if (onSend) return onSend();
      return jsonResponse(200, gameState());
    }
    return jsonResponse(404, { error: 'Not found' });
  };

  return {
    document,
    room1,
    room2,
    message: byId.get('message'),
    guess: byId.get('guess'),
    sendBtn,
    guessBtn,
    guessForm,
    examples: byId.get('examples'),
    status: byId.get('status'),
    gameState,
    visits,
    starts,
    again: byId.get('again'),
  };
}

export function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

export async function loadPage() {
  await import(`../../src/vault/public/app.js?page=${Date.now()}-${Math.random()}`);
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (globalThis.document.getElementById('wake')?.hidden === true) return;
  }
}
