// Small helpers for building page elements and for waiting.
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const isPhone = () => innerWidth < 820;
export const isShortPhone = () => isPhone() && innerHeight < 760;
export const byId = (id) => document.getElementById(id);
export const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** `el('p', { class: 'why', text: 'Hi' }, child)`. Text always goes in as text, never as HTML. */
export function el(tag, { class: className, text, on = {}, ...attributes } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  for (const [name, listener] of Object.entries(on)) node.addEventListener(name, listener);
  node.append(...children.filter((child) => child != null));
  return node;
}

export const outsideLink = (href, text, className) => (
  el('a', { href, text, target: '_blank', rel: 'noopener', ...(className ? { class: className } : {}) })
);

export const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
