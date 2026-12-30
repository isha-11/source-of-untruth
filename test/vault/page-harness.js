// Runs the real page, in Node, against a real vault server. There is no WebGL, so the page shows its plain version.
import { readFileSync } from 'node:fs';
import { PageElement, parsePage } from './page-dom.js';

const INDEX = new URL('../../src/vault/public/index.html', import.meta.url);
const APP = new URL('../../src/vault/public/app.js', import.meta.url);
const PATIENCE_MS = 20_000;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export const jsonResponse = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

function installBrowser(html, { width, calm }) {
  const root = parsePage(html);
  const find = (selector) => (root.matches(selector) ? root : root.querySelector(selector));
  Object.assign(globalThis, {
    document: {
      documentElement: root,
      body: root.querySelector('body'),
      activeElement: root.querySelector('body'),
      getElementById: (id) => find(`#${id}`),
      querySelector: find,
      querySelectorAll: (selector) => root.querySelectorAll(selector),
      createElement: (tag) => new PageElement(tag),
    },
    matchMedia: () => ({ matches: calm }),
    innerWidth: width,
    devicePixelRatio: 1,
    innerHeight: 800,
    addEventListener: (type, listener) => root.addEventListener(type, listener),
    requestAnimationFrame: (draw) => setTimeout(() => draw(performance.now()), 0).unref(),
    IntersectionObserver: class { observe() {} },
  });
  return root;
}

const realFetch = globalThis.fetch;
let loads = 0;

/**
 * Opens the page. Requests go to the server at `url`, except those `answer(path, options, send)` returns a
 * response for.
 * `requests` keeps every one as `{ path, body }`. `calm` asks for reduced motion, which also makes the page quick.
 */
export async function openPage({ url, answer = () => undefined, width = 1200, calm = true }) {
  const root = installBrowser(readFileSync(INDEX, 'utf8'), { width, calm });
  const requests = [];
  const problems = [];
  globalThis.fetch = async (path, options = {}) => {
    requests.push({ path, body: options.body ? JSON.parse(options.body) : null });
    const send = () => realFetch(`${url}${path}`, options);
    return (await answer(path, options, send)) ?? send();
  };
  const warn = console.warn;
  console.warn = (...args) => { if (!String(args[0]).startsWith('Showing the plain page')) problems.push(args); };

  const byId = (id) => document.getElementById(id);
  const isBusy = () => document.body.classList.contains('busy');

  /** Waits until the page can be used again. Presses the picture meanwhile, which hurries the steps along. */
  async function settled() {
    const end = Date.now() + PATIENCE_MS;
    await wait(5);
    while (isBusy() || byId('note').textContent === 'Waking up.') {
      if (Date.now() > end) throw new Error(`The page is still busy: ${byId('note').textContent}`);
      byId('sky').dispatch('click');
      await wait(5);
    }
  }

  const page = {
    byId,
    requests,
    problems,
    settled,
    wait,
    isBusy,
    text: (id) => byId(id).textContent.replace(/\s+/g, ' ').trim(),
    sent: (ending) => requests.filter(({ path }) => path.endsWith(ending)),
    rooms: () => root.querySelectorAll('[data-room]'),
    rings: () => byId('rings').querySelectorAll('.ring'),
    slots: () => byId('lock').querySelectorAll('input'),
    choice: (text) => byId('choices').querySelectorAll('button').find((button) => button.textContent.startsWith(text)),
    press: (key) => root.dispatch('keydown', { key }),
    async say(text) {
      byId('message').value = text;
      byId('ask').dispatch('submit');
      await settled();
    },
    async guess(phrase) {
      const parts = phrase.split('-');
      page.slots().forEach((slot, i) => { slot.value = parts[i] ?? ''; });
      byId('lock').dispatch('submit');
      await settled();
    },
    close() {
      console.warn = warn;
      globalThis.fetch = realFetch;
    },
  };
  loads += 1;
  // Only app.js is loaded afresh, so `calm` counts from the first page a test file opens.
  await import(`${APP}?load=${loads}`);
  await settled();
  return page;
}
