// A small DOM for running the page in Node, built from the real index.html so that its ids can never drift.
// It knows only what the page uses. No extra packages.
const VOID_TAGS = new Set(['meta', 'link', 'input', 'path', 'br', 'img']);
const FLAGS = new Set(['hidden', 'disabled']);

class TextNode {
  constructor(text) { this.textContent = text; }
}

class ClassList {
  #names = new Set();
  get value() { return [...this.#names].join(' '); }
  set value(text) { this.#names = new Set(String(text).split(/\s+/).filter(Boolean)); }
  add(...names) { names.forEach((name) => this.#names.add(name)); }
  remove(...names) { names.forEach((name) => this.#names.delete(name)); }
  contains(name) { return this.#names.has(name); }
  toggle(name, on = !this.contains(name)) {
    if (on) this.add(name);
    else this.remove(name);
    return on;
  }
}

export class PageElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.childNodes = [];
    this.classList = new ClassList();
    this.attributes = {};
    this.dataset = {};
    this.style = { setProperty() {} };
    this.listeners = {};
    this.hidden = false;
    this.isDisabled = false;
    this.value = '';
    this.placeholder = '';
    this.id = '';
    this.offsetHeight = 0;
    this.offsetWidth = 0;
    this.open = false;
  }

  get disabled() { return this.isDisabled; }
  /** As in a browser, a control that is turned off loses the focus. */
  set disabled(on) {
    this.isDisabled = on;
    const { document } = globalThis;
    if (on && document?.activeElement === this) document.activeElement = document.body;
  }

  get className() { return this.classList.value; }
  set className(text) { this.classList.value = text; }
  get children() { return this.childNodes.filter((node) => node instanceof PageElement); }
  get lastChild() { return this.childNodes.at(-1) ?? null; }
  get textContent() { return this.childNodes.map((node) => node.textContent).join(''); }
  set textContent(text) { this.childNodes = text === '' ? [] : [new TextNode(String(text))]; }
  get innerHTML() { throw new Error('The page must not use innerHTML'); }
  set innerHTML(_) { throw new Error('The page must not use innerHTML'); }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (FLAGS.has(name)) this[name] = true;
    else if (name === 'class') this.className = value;
    else if (name.startsWith('data-')) this.dataset[name.slice(5)] = String(value);
    else if (name === 'id' || name === 'placeholder' || name === 'value') this[name] = String(value);
  }

  getAttribute(name) { return this.attributes[name] ?? null; }
  append(...nodes) {
    this.childNodes.push(...nodes.map((node) => (typeof node === 'string' ? new TextNode(node) : node)));
  }

  replaceChildren(...nodes) {
    this.childNodes = [];
    this.append(...nodes);
  }

  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  removeEventListener(type, listener) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((other) => other !== listener);
  }

  dispatch(type, event = {}) {
    for (const listener of this.listeners[type] ?? []) listener({ preventDefault() {}, target: this, ...event });
  }

  /** A real browser sends no click to a disabled or hidden button. */
  click() { if (!this.disabled && !this.hidden) this.dispatch('click'); }
  focus() { globalThis.document.activeElement = this; }
  matches(selector) { return selector.split(',').some((part) => matchesOne(this, part.trim())); }
  querySelectorAll(selector) {
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector),
    ]);
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  animate() { return { finished: Promise.resolve() }; }
  remove() {}
  setPointerCapture(id) { this.captured = id; }
  hasPointerCapture(id) { return this.captured === id; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; }
  /** No WebGL, and a flat canvas that takes any drawing. */
  getContext(kind) {
    return kind === '2d' ? new Proxy({}, { get: () => () => ({ width: 1 }), set: () => true }) : null;
  }
  showModal() { this.open = true; }
  close() { this.open = false; }
}

function matchesOne(element, selector) {
  if (selector === ':focus-visible') return false;
  if (selector.startsWith('#')) return element.id === selector.slice(1);
  if (selector.startsWith('.')) return element.classList.contains(selector.slice(1));
  const data = /^\[data-([a-z]+)\]$/.exec(selector);
  if (data) return data[1] in element.dataset;
  if (/^[a-z0-9]+$/.test(selector)) return element.tagName === selector.toUpperCase();
  throw new Error(`page-dom.js does not know the selector ${selector}`);
}

/** Turns the page's own markup into elements. Enough for well-formed HTML without comments or inline scripts. */
export function parsePage(html) {
  const root = new PageElement('html');
  const open = [root];
  const tokens = html.matchAll(/<(\/?)([a-zA-Z0-9]+)((?:\s+[a-zA-Z-]+(?:="[^"]*")?)*)\s*>|([^<]+)/g);
  for (const [, closing, tag, attributes, text] of tokens) {
    if (text !== undefined) {
      if (text.trim() !== '') open.at(-1).append(text);
    } else if (closing) {
      if (tag !== 'html') open.pop();
    } else if (tag !== 'html') {
      const element = new PageElement(tag);
      for (const [, name, value = ''] of attributes.matchAll(/([a-zA-Z-]+)(?:="([^"]*)")?/g)) {
        element.setAttribute(name, value);
      }
      open.at(-1).append(element);
      if (!VOID_TAGS.has(tag)) open.push(element);
    }
  }
  if (open.length !== 1) throw new Error(`index.html leaves <${open.at(-1).tagName.toLowerCase()}> open`);
  return root;
}
