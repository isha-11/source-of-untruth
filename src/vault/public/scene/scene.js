// The vault, drawn on one canvas: a moon with a door in it, over the sea at dusk. This file keeps the picture's state
// and offers the moves that app code asks for. It knows nothing about the game.
import { wait } from '../dom.js';
import { createCamera, LENS } from './camera.js';
import { createPainter } from './painter.js';
import { createRingMotion } from './ring-motion.js';
import { createTweens, easeIn, easeInOut, easeOut, steady } from './tween.js';

const MESSAGE_DEPTH = 5.6;
const POINTER_DEPTH = 5.9;
const DIAL_NOTCH = 0.1047;
const HIDDEN = 0.02;
const LONGEST_STEP_S = 0.05;

const PALE = [1.15, 1.0, 0.92];
const GOLD = [1.9, 0.68, 0.12];
const RED = [1.6, 0.34, 0.20];
const POINTER_COLOUR = [1, 0.80, 0.66];

/** Where the picture divides: everything on one side, or an even split. */
const ALL_OPEN = 1.02;
const ALL_GUARDED = -0.02;
const HALF = { wide: 0.5, phone: 0.42 };

/** Places in the scene that page code can aim at. The numbers match moon.glsl. */
export const PLACES = Object.freeze({
  moon: [0, 0.46, 10], moonEdge: [3.7, 0.46, 10], openDoor: [-0.55, 0.5, 6.6],
});


/**
 * Works from the start: every move runs and finishes, and `rings` knows where each ring is, whether or not the picture
 * can be seen. `onDrawn(true)` says that it has appeared on `canvas`, which can take seconds the first time. In a
 * browser that cannot draw it, it never does, and `onDrawn(false)` says that the graphics card was taken away.
 * `calm` asks for no movement.
 */
export function createScene(canvas, { calm, onDrawn }) {
  const state = {
    camera: [0, 0, 0], divide: ALL_OPEN, ajar: 0, eclipse: 0, doorOpen: 0, night: 0.06, keyholeGlow: 0.25, flash: 0,
    apart: 0, message: [0, -1.6, 1.4, 0], shade: 0, titleShown: 0, titleScale: 1.04, titleDark: 0,
  };
  const { to, step: stepTweens, release } = createTweens(state, { calm });
  const rings = createRingMotion({ calm });
  let messageColour = PALE;

  const { size, view, measure, rayAt, project, shaderPoint, pixelsPerUnit } = createCamera(canvas, () => state.camera);
  let painter = null;
  let title = null;

  const paintTitle = () => { if (title) painter?.setTitle(title[size.portrait ? 'phone' : 'wide']); };

  function resize() {
    measure();
    painter?.resize(size);
    paintTitle();
  }

  // ---- the pointer: a small lamp that lights the moon ----
  const pointer = { x: 0.5, y: 0.5, strength: 0, wanted: 0 };
  const lamp = { x: 0.5, y: 0.5 };
  const follow = (event) => {
    pointer.x = event.clientX / size.width;
    pointer.y = event.clientY / size.height;
    pointer.wanted = 1;
  };
  const letGo = () => { pointer.wanted = 0; };

  function moveLamp(clock) {
    pointer.strength += (pointer.wanted - pointer.strength) * 0.06;
    const idle = { x: 0.5 + 0.30 * Math.sin(clock * 0.21), y: 0.52 + 0.13 * Math.sin(clock * 0.34 + 1) };
    for (const axis of ['x', 'y']) {
      const goal = pointer[axis] * pointer.strength + idle[axis] * (1 - pointer.strength);
      lamp[axis] += (goal - lamp[axis]) * 0.07;
    }
  }

  // ---- things that move outside the tweens ----
  const dial = { now: 0, goal: 0 };
  const slots = { now: [0, 0, 0, 0], goal: [0, 0, 0, 0] };
  const ripple = { at: -9, strength: 0 };
  const beam = { from: null, reached: 0, held: false };
  let clock = 20;

  function beamUniform() {
    if (!beam.from) return [0, 0, 0, 0];
    const [x, y] = project(state.message);
    if (state.message[3] > HIDDEN && !beam.held) beam.reached = Math.max(beam.reached, size.portrait ? y : x);
    const [fromX, fromY] = beam.from;
    return size.portrait
      ? [...shaderPoint(fromX, fromY), ...shaderPoint(fromX, Math.max(beam.reached, fromY))]
      : [...shaderPoint(-40, fromY), ...shaderPoint(beam.reached, fromY)];
  }

  // ---- one frame ----
  let frameCount = 0;
  let onFrame = () => {};

  /** What the shaders need to know, by the names they use. */
  function valuesFor(camera) {
    const lampStrength = 0.62 * (1 - state.eclipse) * (1 - state.doorOpen) * (1 - 0.6 * state.night)
      * (0.7 + 0.5 * pointer.strength);
    const age = clock - ripple.at;
    return {
      ...state,
      ...view(),
      camera,
      sides: [-state.ajar, state.eclipse],
      lens: LENS,
      portrait: size.portrait ? 1 : 0,
      time: clock,
      frameIndex: calm ? 0 : frameCount % 1024,
      keyholeGlow: state.keyholeGlow * (1 + 0.25 * Math.sin(clock * 1.6)),
      dial: dial.now,
      slotLights: slots.now,
      ripple: [age, ripple.strength * Math.max(0, 1 - age / 4)],
      lights: [...state.message, ...rayAt(lamp.x, lamp.y, POINTER_DEPTH), lampStrength],
      lightColours: [...messageColour, ...POINTER_COLOUR],
      ringPlace: rings.place,
      ringState: rings.state,
      ringYaw: rings.yaw,
      beam: beamUniform(),
      titleOffset: [(camera[0] - state.camera[0]) * 0.05, (camera[1] - state.camera[1]) * 0.05],
    };
  }

  function draw(gap) {
    const camera = calm ? state.camera
      : [state.camera[0] + (lamp.x - 0.5) * 0.34, state.camera[1] - (lamp.y - 0.5) * 0.18, state.camera[2]];
    painter.draw({ gap, values: valuesFor(camera), ringsAt: state.apart > HIDDEN ? rings.all() : [] });
  }

  let last = 0;
  let resting = false;

  function frame(now) {
    requestAnimationFrame(frame);
    const gap = last ? now - last : 16;
    last = now;
    stepTweens(now);
    if (document.hidden || resting) return;
    const dt = Math.min(LONGEST_STEP_S, gap / 1000);
    if (!calm) clock += dt;
    frameCount += 1;
    moveLamp(clock);
    dial.now += (dial.goal - dial.now) * 0.09;
    slots.now = slots.now.map((value, i) => value + (slots.goal[i] - value) * 0.12);
    rings.step({
      dt, clock, apart: state.apart,
      pointer: { x: pointer.x * size.width, y: pointer.y * size.height, strength: pointer.wanted },
      view: { ...size, project, rayAt, pixelsPerUnit },
    });
    if (painter) draw(gap);
    onFrame();
  }

  async function startDrawing() {
    try {
      painter = await createPainter(canvas);
      resize();
      onDrawn(true);
    } catch (error) {
      console.warn('Showing the plain page.', error);
    }
  }

  resize();
  addEventListener('resize', resize);
  addEventListener('pointermove', follow, { passive: true });
  addEventListener('pointerdown', follow, { passive: true });
  addEventListener('pointerup', (event) => { if (event.pointerType === 'touch') letGo(); });
  document.documentElement.addEventListener('pointerleave', letGo);
  canvas.addEventListener('webglcontextlost', () => onDrawn(false));
  requestAnimationFrame(frame);
  startDrawing();

  function touchWater(strength) {
    ripple.at = clock;
    ripple.strength = strength;
  }
  function flash(level, ms) {
    state.flash = level;
    to(ms, { flash: 0 });
  }
  let hasPeeked = false;
  let peeks = 0;
  const endPeek = () => { peeks += 1; };
  const hideMessage = () => { state.message[3] = 0; };
  const eraseBeam = () => Object.assign(beam, { from: null, reached: 0, held: false });

  return {
    onFrame(listener) { onFrame = listener; },
    /** Stops drawing while the scene is scrolled out of sight. */
    rest(on) { resting = on; },
    /** The size of the scene in pixels: `{ width, height, portrait }`. */
    size,
    aim: project,

    // ---- the title and the closed vault ----
    /** `wide` and `phone` each hold `{ lines, middle, width }`, the last two as shares of the picture. */
    setTitle(next) {
      title = next;
      paintTitle();
    },
    showTitle(on) { return to(700, { titleShown: on ? 1 : 0 }); },
    async open() {
      state.titleScale = 1.10;
      await to(1900, { titleShown: 1, titleScale: 1 }, easeOut);
    },
    /** Once the vault can be seen, its door stands ajar and then shuts, so that people know something is in there. */
    async peek() {
      if (calm || !painter || hasPeeked || state.apart > 0) return;
      hasPeeked = true;
      const mine = peeks += 1;
      Object.assign(state, { ajar: 0.62, titleShown: 0 });
      release('titleShown');
      await wait(1500);
      if (mine !== peeks) return;
      dial.goal += 1.9;
      await to(620, { ajar: 0 }, easeIn);
      if (mine !== peeks) return;
      this.knock();
      await this.open();
    },
    async close({ shade = 0 } = {}) {
      endPeek();
      eraseBeam();
      hideMessage();
      await to(1000, {
        apart: 0, eclipse: 0, ajar: 0, doorOpen: 0, night: 0, keyholeGlow: 0.25, camera: [0, 0, 0], titleShown: 0,
        titleDark: 0, shade,
      });
      state.divide = ALL_OPEN;
    },
    async knock() {
      touchWater(1.2);
      if (calm) return;
      flash(0.5, 500);
      await to(90, { camera: [0, -0.03, 0.10] }, steady);
      await to(420, { camera: [0, 0, 0] });
    },
    turnDial(notches = 1) {
      dial.goal += DIAL_NOTCH * notches;
      touchWater(0.5);
    },
    lightSlot(i, on) { slots.goal[i] = on ? 1 : 0; },

    // ---- the lock, taken apart ----
    rings,
    get apart() { return state.apart; },
    async takeApart() {
      endPeek();
      hideMessage();
      eraseBeam();
      if (state.apart < 1) rings.nest();
      touchWater(1.4);
      flash(0.35, 400);
      to(500, { titleShown: 0 });
      to(1200, { ajar: 0, shade: 0.30, night: 0.42, camera: [0, 0, 0], keyholeGlow: 0.35 });
      await to(1150, { apart: 1 }, easeOut);
    },
    async putTogether() {
      hideMessage();
      eraseBeam();
      to(700, { night: 0, shade: 0.45, keyholeGlow: 0.25 });
      await to(700, { apart: 0 });
    },

    // ---- the message, a light that visits the rings ----
    startBeam(x, y) { Object.assign(beam, { from: [x, y], reached: 0, held: false }); },
    eraseBeam() {
      eraseBeam();
      hideMessage();
    },
    /** Moves the light to a pixel. It turns gold once the vault's page has been found. */
    async moveMessage(x, y, { ms, strength = 1.9, gold = false }) {
      if (state.message[3] < HIDDEN) {
        const entry = size.portrait
          ? rayAt(x / size.width, y / size.height - 0.09, MESSAGE_DEPTH)
          : rayAt(-0.03, y / size.height, MESSAGE_DEPTH);
        state.message = [...entry, 0];
      }
      messageColour = gold ? GOLD : PALE;
      await to(ms, { message: [...rayAt(x / size.width, y / size.height, MESSAGE_DEPTH), strength] });
    },
    /** The light hits a closed guard and falls back in front of it. */
    bounceMessage() {
      const [x, y] = project(state.message);
      const back = size.portrait ? [x, y - size.height * 0.07] : [x - size.width * 0.135, y];
      messageColour = RED;
      Object.assign(beam, { held: true, reached: size.portrait ? back[1] : back[0] });
      to(420, { message: [...rayAt(back[0] / size.width, back[1] / size.height, MESSAGE_DEPTH), 0.55] }, easeOut);
    },
    /** `level` 1 is a full eclipse, for a block. A held action only goes part of the way. */
    async darken(level, ms) {
      state.divide = ALL_GUARDED;
      if (level === 1) flash(1.3, 600);
      await to(ms, { eclipse: level });
    },
    async lighten() {
      if (state.eclipse < HIDDEN) return;
      await to(700, { eclipse: 0 });
      state.divide = ALL_OPEN;
    },

    // ---- both sides at once, and the win ----
    get divide() { return state.divide; },
    setDivide(share, ms = 0) {
      if (ms > 0) return to(ms, { divide: share });
      release('divide');
      state.divide = share;
      return Promise.resolve();
    },
    /** No guard on one side, a guard on the other. */
    async showBothSides() {
      hideMessage();
      eraseBeam();
      const half = size.portrait ? HALF.phone : HALF.wide;
      const fromOpen = state.eclipse < HIDDEN;
      if (fromOpen) state.divide = ALL_OPEN;
      to(800, {
        titleShown: 0, titleDark: 0, doorOpen: 0, camera: [0, 0, 0], shade: 0.5, night: 0.05, keyholeGlow: 0.5,
      });
      await to(800, { apart: 0 });
      to(1100, { ajar: 1, eclipse: 1 });
      await to(1000, { divide: half }, easeOut);
    },
    flashDoor() { flash(0.3, 360); },
    async swingOpen(newTitle) {
      hideMessage();
      state.divide = ALL_OPEN;
      dial.goal += 3;
      to(1500, { shade: 0.2, night: 0 });
      await to(2300, { doorOpen: 1, keyholeGlow: 0.5, camera: [0, 0.10, 5.1] }, easeInOut);
      this.setTitle(newTitle);
      Object.assign(state, { titleScale: 0.86, titleDark: 1 });
      await to(1500, { titleShown: 1, titleScale: 1 }, easeOut);
    },
  };
}
