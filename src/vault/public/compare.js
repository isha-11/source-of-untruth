// The split picture: no guard on one side, a guard on the other, and a line between them that can be dragged.
import { byId, el, isPhone } from './dom.js';

const EDGE = 0.02;
const KEY_STEP = 0.05;
const KEY_MS = 120;
const KEYS = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
const FADE_FROM = 0.22;
const FADE_OVER = 0.14;
const PHONE_TOP = 70;

const clamp = (value, least, most) => Math.max(least, Math.min(most, value));

export function createCompare({ scene }) {
  const [open, guarded, divider] = ['side-open', 'side-guarded', 'divider'].map(byId);
  let shown = false;

  const moveTo = (share, ms) => scene.setDivide(clamp(share, EDGE, 1 - EDGE), ms);
  divider.addEventListener('pointerdown', (event) => divider.setPointerCapture(event.pointerId));
  divider.addEventListener('pointermove', (event) => {
    if (!divider.hasPointerCapture(event.pointerId)) return;
    moveTo(isPhone() ? event.clientY / scene.size.height : event.clientX / scene.size.width);
  });
  divider.addEventListener('keydown', (event) => {
    if (!(event.key in KEYS)) return;
    event.preventDefault();
    moveTo(scene.divide + KEYS[event.key] * KEY_STEP, KEY_MS);
  });

  /** Lays both sides out around the divide. Called after every frame of the scene. */
  function followScene() {
    if (!shown) return;
    const share = clamp(scene.divide, 0, 1);
    const foot = byId('panel').offsetHeight;
    divider.style.setProperty('--at', `${share * 100}%`);
    divider.setAttribute('aria-valuenow', String(Math.round(share * 100)));
    divider.setAttribute('aria-orientation', isPhone() ? 'vertical' : 'horizontal');
    if (isPhone()) {
      open.style.inset = `${PHONE_TOP}px 0 ${Math.max(foot, scene.size.height * (1 - share))}px 0`;
      guarded.style.inset = `${Math.max(PHONE_TOP, scene.size.height * share)}px 0 ${foot}px 0`;
    } else {
      open.style.inset = `0 ${(1 - share) * 100}% ${foot + 22}px 0`;
      guarded.style.inset = `0 0 ${foot + 22}px ${share * 100}%`;
    }
    open.style.opacity = clamp((share - FADE_FROM) / FADE_OVER, 0, 1);
    guarded.style.opacity = clamp((1 - FADE_FROM - share) / FADE_OVER, 0, 1);
  }

  return {
    followScene,
    /** Each side is a list of nodes under its name. */
    fill(openNodes, guardedNodes) {
      open.replaceChildren(el('h2', { text: 'No guards' }), ...openNodes);
      guarded.replaceChildren(el('h2', { text: 'Guards on' }), ...guardedNodes);
    },
    show(on) {
      shown = on;
      document.body.classList.toggle('comparing', on);
      for (const part of [open, guarded, divider]) part.hidden = !on;
    },
  };
}
