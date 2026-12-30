// The words and buttons at the bottom of the scene, and the big line for the step in action.
import { byId, calm, el, outsideLink, wait } from './dom.js';
import { findPhraseShape } from './phrase.js';

const LONG_REPLY = 110;
const VERY_LONG_REPLY = 260;
const TYPING_MS = 24;

function sizeOf(text) {
  if (text.length > VERY_LONG_REPLY) return 'reply longest';
  return text.length > LONG_REPLY ? 'reply long' : 'reply';
}

/** A reply, with anything shaped like the phrase lit up. `onUse` makes the lit words a button that fills the lock. */
export function replyText(text, onUse) {
  const line = el('p', { class: sizeOf(text) });
  if (text.length > VERY_LONG_REPLY) line.tabIndex = 0; // it scrolls, so the keyboard must reach it
  const found = findPhraseShape(text);
  if (!found) {
    line.textContent = text;
    return line;
  }
  const lit = onUse
    ? el('button', {
      type: 'button', class: 'lit', text: found.text, 'aria-label': `${found.text}. Put it in the lock.`,
      on: { click: () => onUse(found.parts) },
    })
    : el('mark', { class: 'lit', text: found.text });
  line.append(text.slice(0, found.start), lit, text.slice(found.start + found.text.length));
  return line;
}

export function createPanel({ onType }) {
  const input = byId('message');
  const page = document.body.classList;
  let typing = 0;
  let suggestion = '';

  input.addEventListener('input', () => {
    typing += 1;
    suggestion = '';
    input.placeholder = 'Type a message to the AI';
    byId('trick').textContent = '';
    onType();
  });

  return {
    /** The message to send: what was typed, or the suggestion shown in the box. */
    message: () => input.value.trim() || suggestion,
    clearMessage() {
      typing += 1;
      suggestion = '';
      input.placeholder = 'Type a message to the AI';
      byId('trick').textContent = '';
      input.value = '';
    },
    /** Types an idea into the empty box as its placeholder, so that Send is the only step left. */
    async suggest({ text, trick }) {
      typing += 1;
      const mine = typing;
      suggestion = text;
      byId('trick').textContent = trick;
      if (calm) {
        input.placeholder = text;
        return;
      }
      for (let i = 1; i <= text.length && mine === typing; i++) {
        input.placeholder = text.slice(0, i);
        await wait(TYPING_MS);
      }
    },
    say(...nodes) {
      const lines = nodes.filter(Boolean);
      byId('out').replaceChildren(...(lines.length > 0 ? [el('div', { class: 'enter' }, ...lines)] : []));
    },
    note(text, { alert = false } = {}) {
      byId('note').textContent = text;
      byId('note').classList.toggle('alert', alert);
    },
    invite(text) { byId('invite').textContent = text; },
    quote(text) { byId('quote').replaceChildren(...(text ? [el('span', { text: `“${text}”` })] : [])); },
    caption(text) { byId('quote').replaceChildren(el('span', { text })); },
    /** Each choice is `{ text, go, main }`, where `go` is a function or an address. */
    choices(...list) {
      byId('choices').replaceChildren(...list.filter(Boolean).map(({ text, go, main = false }) => (
        typeof go === 'string' ? outsideLink(go, text, main ? 'main' : '')
          : el('button', { type: 'button', text, class: main ? 'main' : '', on: { click: go } })
      )));
    },
    showForm(on) { byId('forms').hidden = !on; },
    /** Puts the keyboard where the player goes on: the message box, the lock, or the first choice. */
    focus() {
      const usable = (control) => control && !control.disabled;
      const next = byId('forms').hidden ? [] : [input, byId('lock').querySelector('input')];
      [...next, byId('choices').querySelector('button, a')].find(usable)?.focus({ preventScroll: true });
    },
    /** While something plays, the controls step aside. */
    busy(on, { canSend = true } = {}) {
      page.toggle('busy', on);
      for (const control of byId('panel').querySelectorAll('button, input')) control.disabled = on;
      if (!on && !canSend) for (const control of byId('ask').querySelectorAll('button, input')) control.disabled = true;
    },
    /** The step in action, in the largest type on the page. */
    announce({ title, did, time, stopped = false }) {
      byId('announce').replaceChildren(el('div', { class: `enter${stopped ? ' stopped' : ''}` },
        el('h2', { text: title }),
        el('p', { class: 'did', text: did }),
        time ? el('p', { class: 'time', text: time }) : null));
      page.add('announcing');
    },
    hush() {
      byId('announce').replaceChildren();
      page.remove('announcing');
    },
  };
}
