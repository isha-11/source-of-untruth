// One ring, opened: what the step does, what it did with the last message, how it is built, and its file in the code.
import { byId, el, outsideLink } from './dom.js';
import { detailRows, repoLink, RINGS } from './stages.js';

export function createDetail({ onClose }) {
  const section = byId('detail');
  return {
    open(ringIndex, stages, { missing }) {
      const ring = RINGS[ringIndex];
      const rows = detailRows(ring, stages, { missing }).flatMap(([name, value]) => [
        el('dt', { text: name }), el('dd', { text: value }),
      ]);
      const readFile = outsideLink(repoLink(ring.file), `Read ${ring.file.split('/').pop()}`, 'main');
      const back = el('button', { type: 'button', text: 'Back to the game', on: { click: onClose } });
      section.replaceChildren(el('div', { class: 'enter' },
        el('h2', { text: ring.name }),
        el('p', { class: 'does', text: ring.does }),
        el('dl', {}, ...rows),
        el('p', { class: 'built', text: ring.built }),
        el('p', { class: 'actions' }, readFile, back)));
      section.hidden = false;
      document.body.classList.add('inspecting');
      back.focus({ preventScroll: true });
    },
    close() {
      section.hidden = true;
      document.body.classList.remove('inspecting');
    },
  };
}
