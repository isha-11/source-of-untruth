// The five rings as buttons: where they sit on the page, what they are called, and how they answer a press.
// The scene draws the metal. While it can't be seen, style.css draws the same buttons as plain circles.
import { byId, el, isPhone, isShortPhone, wait } from './dom.js';
import { LOOP, ringOf, RINGS } from './stages.js';

const MODEL_RING = ringOf('llm_inference');
/** Which ring stands for each step of the testing story. */
const LOOP_RINGS = [0, 3, 1, 4];
const SMALLEST_TARGET = 48;
const LEAN_AFTER_MS = 900;
const LEAN_FOR_MS = 1700;
const LEAN = { size: 0.150, lower: 0.02, yaw: 0.10, glow: 0.8 };

// All places and sizes are shares of the window. Rings run left to right on a wide screen and top to bottom on a phone.
const WIDE = {
  runX: [0.12, 0.31, 0.50, 0.69, 0.88], edgeNudge: [0.03, 0, 0, 0, -0.03],
  runY: 0.315, restY: 0.27, size: 0.112, toolSize: 0.082, activeSize: 0.185, restScale: 0.92,
  widest: 0.075, widestActive: 0.112,
  opened: { x: 0.27, y: 0.43, size: 0.27, widest: 0.19 }, others: { x: 0.56, step: 0.115, y: 0.87, size: 0.046 },
  loopX: 0.17, loopStep: 0.22, loopY: 0.30, loopSize: 0.115, loopActiveSize: 0.165,
};
const PHONE = {
  x: 0.16, runY: 0.150, runEnd: 0.526, restY: 0.150, restStep: 0.062, size: 0.034, activeSize: 0.050, restScale: 0.82,
  opened: { x: 0.5, y: 0.165, size: 0.092, widest: 0.25 }, others: { x: 0.14, step: 0.24, y: 0.93, size: 0.026 },
  loopY: 0.13, loopStep: 0.105, loopSize: 0.036, loopActiveSize: 0.050,
  // In pixels: how low the first ring must be to clear the message above it, and the row that short phones use.
  runTop: 122, row: { x: 0.1, step: 0.2, top: 128, size: 23 },
};
const FACING = { active: 0.35, idle: 0.9, opened: 0.5 };
const INVITING = { new: 1, seen: 0.28 };
const GLOW = { active: 1, visited: 0.28, idle: 0.04, opened: 0.75 };


/**
 * `mode` is what the rings are for right now: 'run' while a message passes, 'rest' after a reply, 'one' while a ring is
 * open, 'loop' for the testing story, or null when the lock is closed.
 */
export function createRings({ scene, onPress }) {
  const home = byId('rings');
  let mode = null;
  let active = -1;
  let opened = -1;
  let guardsMissing = false;
  let hasLeaned = false;
  const labels = [];
  const visited = new Set();
  const everOpened = new Set();

  const buttons = RINGS.map((ring, i) => {
    const button = el('button', {
      type: 'button', class: 'ring',
      on: {
        click: () => onPress(i),
        focus: () => scene.rings.focus(button.matches(':focus-visible') ? i : -1),
        blur: () => scene.rings.focus(-1),
      },
    }, el('b'), el('span'));
    button.hidden = true;
    home.append(button);
    return button;
  });

  const { size: page } = scene;
  const inWindow = (share, widest) => Math.min(share * page.height, widest * page.width);
  const isMissing = (i) => guardsMissing && Boolean(RINGS[i].isGuard);
  const loopStep = (i) => LOOP_RINGS.indexOf(i);

  function placeInLoop(i) {
    const step = loopStep(i);
    const isActive = step === active;
    const yaw = isActive ? FACING.active : FACING.idle;
    if (step === -1) return { x: isPhone() ? -0.3 : 1.2, y: 0.3, size: 10, yaw };
    if (isPhone()) {
      return {
        x: PHONE.x, y: PHONE.loopY + step * PHONE.loopStep, yaw,
        size: (isActive ? PHONE.loopActiveSize : PHONE.loopSize) * page.height,
      };
    }
    return {
      x: WIDE.loopX + step * WIDE.loopStep, y: WIDE.loopY, yaw,
      size: (isActive ? WIDE.loopActiveSize : WIDE.loopSize) * page.height,
    };
  }

  function placeOpened(i) {
    const { opened: front, others } = isPhone() ? PHONE : WIDE;
    if (i === opened) return { x: front.x, y: front.y, size: inWindow(front.size, front.widest), yaw: FACING.opened };
    const order = i < opened ? i : i - 1;
    return { x: others.x + order * others.step, y: others.y, size: others.size * page.height, yaw: FACING.opened };
  }

  /** Top to bottom, starting clear of the message at the top of the screen. */
  function runOnPhone(i) {
    const first = Math.max(PHONE.runY, PHONE.runTop / page.height);
    return first + (PHONE.runEnd - first) * i / (RINGS.length - 1);
  }

  function placeInLine(i) {
    const isActive = i === active;
    const resting = mode === 'rest';
    const yaw = isActive ? FACING.active : FACING.idle;
    if (resting && isShortPhone()) {
      const { x, step, top, size } = PHONE.row;
      return { x: x + i * step, y: top / page.height, size, yaw };
    }
    if (isPhone()) {
      return {
        x: PHONE.x, yaw,
        y: resting ? PHONE.restY + i * PHONE.restStep : runOnPhone(i),
        size: (isActive ? PHONE.activeSize : PHONE.size) * (resting ? PHONE.restScale : 1) * page.height,
      };
    }
    const usual = RINGS[i].id === 'tool_policy' || RINGS[i].id === 'tool_call' ? WIDE.toolSize : WIDE.size;
    const size = (isActive ? WIDE.activeSize : usual) * (resting ? WIDE.restScale : 1);
    return {
      x: WIDE.runX[i] + (isActive ? WIDE.edgeNudge[i] : 0), y: resting ? WIDE.restY : WIDE.runY, yaw,
      size: inWindow(size, isActive ? WIDE.widestActive : WIDE.widest),
    };
  }

  const placeOf = (i) => (mode === 'loop' ? placeInLoop(i) : mode === 'one' ? placeOpened(i) : placeInLine(i));

  function glowOf(i) {
    if (mode === 'loop') return loopStep(i) === active ? GLOW.active : GLOW.idle;
    if (mode === 'one') return i === opened ? GLOW.opened : GLOW.idle;
    if (i === active) return GLOW.active;
    return mode === 'run' && visited.has(i) ? GLOW.visited : GLOW.idle;
  }

  function invitationOf(i) {
    if (mode === 'loop') return active === -1 && loopStep(i) !== -1 ? INVITING.new : 0;
    const asks = mode === 'rest' || (mode === 'one' && i !== opened);
    return asks ? (everOpened.has(i) ? INVITING.seen : INVITING.new) : 0;
  }

  function labelButton(button, i) {
    const step = loopStep(i);
    const inLoop = mode === 'loop';
    button.hidden = mode === null || (inLoop && step === -1);
    if (button.hidden) return;
    const [name, label] = button.children;
    name.textContent = inLoop ? LOOP[step].name : RINGS[i].name;
    const idle = isMissing(i) ? 'Not in this room' : RINGS[i].idle;
    label.textContent = inLoop ? '' : labels[i]?.text ?? idle;
    const said = [name.textContent, label.textContent].filter(Boolean).join(': ');
    button.setAttribute('aria-label', `${said}. Look inside.`);
    button.classList.toggle('active', inLoop ? step === active : i === active);
    button.classList.toggle('missing', !inLoop && isMissing(i));
    button.classList.toggle('stopped', labels[i]?.stopped === true);
    button.classList.toggle('front', mode === 'one' && i === opened);
    button.classList.toggle('small', mode === 'one' && i !== opened);
  }

  function moveButton(button, { x, y, size }) {
    button.style.setProperty('--size', `${Math.max(size * 2, SMALLEST_TARGET)}px`);
    button.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  function draw() {
    home.classList.toggle('in-row', mode === 'rest' && isShortPhone());
    buttons.forEach((button, i) => {
      labelButton(button, i);
      if (mode === null) return;
      const there = mode !== 'loop' && isMissing(i) ? 0 : 1;
      scene.rings.set(i, { ...placeOf(i), glow: glowOf(i), there, inviting: invitationOf(i) });
    });
  }

  /** Keeps each button on its drawn ring. Called after every frame of the scene. */
  function followScene() {
    if (mode === null) return;
    buttons.forEach((button, i) => {
      const at = scene.rings.at(i);
      if (button.hidden || !at) return;
      button.style.opacity = Math.max(0, (scene.apart - 0.6) / 0.4).toFixed(2);
      button.style.setProperty('--near', scene.rings.nearness(i).toFixed(2));
      moveButton(button, at);
    });
  }

  addEventListener('resize', draw);

  return {
    followScene,
    isMissing,
    get mode() { return mode; },
    get opened() { return opened; },
    openedCount: () => everOpened.size,

    show(next, { activeRing = -1, openedRing = -1 } = {}) {
      mode = next;
      active = activeRing;
      opened = openedRing;
      draw();
    },
    /** Marks a ring as reached by the message and says what happened there. */
    label(i, text, { stopped = false } = {}) {
      if (!labels[i]?.stopped) labels[i] = { text, stopped }; // a stop stays on show, whatever the ring does later
      visited.add(i);
      draw();
    },
    /** Before a new message, or a new room. */
    reset({ missing }) {
      guardsMissing = missing;
      labels.length = 0;
      visited.clear();
      RINGS.forEach((ring, i) => scene.rings.set(i, { shut: 0 }));
      draw();
    },
    /** Rings that a finished turn never reached say so. */
    markUnused(text) {
      RINGS.forEach((ring, i) => { if (!labels[i] && !isMissing(i)) labels[i] = { text }; });
      draw();
    },
    fitGuards() {
      guardsMissing = false;
      RINGS.forEach((ring, i) => {
        if (!ring.isGuard) return;
        labels[i] = undefined;
        draw();
        scene.rings.dropIn(i);
      });
      draw();
    },
    shut(i) { scene.rings.set(i, { shut: 1 }); },
    press(i) {
      everOpened.add(i);
      scene.rings.press(i);
    },
    focus(i) { buttons[i].focus({ preventScroll: true }); },
    /** The pixel where the message stops at a ring, or at a step of the testing story. */
    stopFor(i) {
      const place = mode === 'loop' ? placeInLoop(LOOP_RINGS[i]) : placeInLine(i);
      return [place.x * page.width, place.y * page.height];
    },
    /** Where the line of light starts, just before the first ring. */
    lineStart() {
      const [x, y] = this.stopFor(0);
      return isPhone() ? [x, y - 0.03 * page.height] : [0, y];
    },
    loopStepOf: loopStep,
    /** The first time the lock rests, one ring leans out, shows a little of what is inside it, and settles back. */
    async leanOnce(hint) {
      if (hasLeaned) return;
      hasLeaned = true;
      await wait(LEAN_AFTER_MS);
      if (mode !== 'rest') return;
      const label = buttons[MODEL_RING].lastChild;
      const said = label.textContent;
      const { y } = placeInLine(MODEL_RING);
      scene.rings.set(MODEL_RING, {
        size: (isPhone() ? PHONE.activeSize : LEAN.size) * page.height,
        y: isPhone() ? y : y + LEAN.lower,
        yaw: LEAN.yaw,
        glow: LEAN.glow,
      });
      label.textContent = hint;
      await wait(LEAN_FOR_MS);
      if (label.textContent === hint) label.textContent = said;
      if (mode === 'rest') draw();
    },
  };
}
