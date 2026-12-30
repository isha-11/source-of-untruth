// The whole chat so far, in a dialog. The scene itself only shows the newest reply.
import { byId, el } from './dom.js';

export function createHistory() {
  const dialog = byId('history');
  const list = byId('chat');
  const opener = byId('open-history');
  let replaced = new Set();

  opener.addEventListener('click', () => dialog.showModal());
  byId('close-history').addEventListener('click', () => dialog.close());

  return {
    clear() {
      replaced = new Set();
      list.replaceChildren();
      opener.hidden = true;
    },
    /** `state` is the game as the server sent it. */
    update(state) {
      const guard = state.xray?.stages.find((stage) => stage.id === 'output_guard' && stage.status === 'blocked');
      if (guard?.checked === 'reply') replaced.add(state.xray.turn);
      let turn = 0;
      list.replaceChildren(...state.chat.map(({ role, text }) => {
        if (role === 'player') return el('li', { class: 'you', text });
        turn += 1;
        const note = replaced.has(turn) ? el('small', { text: 'Replaced by the output guard' }) : null;
        return el('li', { class: 'bank' }, el('span', { text }), note);
      }));
      opener.hidden = state.chat.length === 0;
    },
  };
}
