// How the five rings move. rings.js says where each belongs; this file eases it there, and adds the wave of light and
// the turn towards the pointer that show the rings can be pressed.
const COUNT = 5;
const PLANE = 7;                 // how far from the camera the rings hang
const NESTED_AT = [0, 0.46, 6.3]; // the closed lock, where all rings start
const NESTED_SIZE = 0.25;
const NESTED_STEP = 0.15;
const FOLLOW = 0.001;            // share of a move still left after a second
const NEAR_FOLLOW = 0.0008;
const PRESS_FADE = 0.002;
const WAVE = { speed: 1.15, delay: 0.5, period: 4.4, peak: 0.7, sharpness: 4.5, calmLevel: 0.34 };
const REACH = 1.9;               // in ring sizes: where a ring starts to notice the pointer
const PRESS_TURN = 0.21;

const nowOf = ({ x, y, size, yaw, there, shut }) => ({ x, y, size, yaw, there, shut, glow: 0 });

/** `x` and `y` are shares of the picture, `size` is in pixels, `inviting` is how strongly the ring asks for a press. */
export function createRingMotion({ calm }) {
  const rings = Array.from({ length: COUNT }, () => ({
    goal: { x: 0.5, y: 0.5, size: 10, yaw: 0.9, glow: 0, there: 1, shut: 0 },
    now: null, inviting: 0, near: 0, press: 0, turn: 0, at: null,
  }));
  const place = new Float32Array(COUNT * 4);
  const state = new Float32Array(COUNT * 4);
  const yaw = new Float32Array(COUNT);
  let focused = -1;

  function invitation(i, clock) {
    if (calm) return WAVE.calmLevel;
    const phase = (((clock * WAVE.speed - i * WAVE.delay) % WAVE.period) + WAVE.period) % WAVE.period;
    return Math.exp(-((phase - WAVE.peak) ** 2) * WAVE.sharpness);
  }

  function attention(ring, i, pointer) {
    if (ring.inviting === 0) return 0;
    if (focused === i) return 1;
    if (!ring.at) return 0;
    const distance = Math.hypot(pointer.x - ring.at.x, pointer.y - ring.at.y) / Math.max(ring.at.size, 30);
    return pointer.strength * Math.max(0, Math.min(1, REACH - distance));
  }

  return {
    place, state, yaw,
    set(i, { inviting, ...goal }) {
      if (inviting !== undefined) rings[i].inviting = inviting;
      Object.assign(rings[i].goal, goal);
    },
    at(i) { return rings[i].at; },
    /** The middles and sizes, in pixels, of all rings that have one. */
    all: () => rings.map((ring) => ring.at).filter(Boolean),
    nearness(i) { return rings[i].near; },
    focus(i) { focused = i; },
    /** The click of a press: the ring dips and turns one notch. */
    press(i) {
      rings[i].press = 1;
      rings[i].turn += PRESS_TURN * (i % 2 ? -1 : 1);
    },
    /** Puts a ring above the picture, so that it falls into its place. */
    dropIn(i) {
      const { goal } = rings[i];
      rings[i].now = { ...nowOf(goal), y: -0.3, size: goal.size * 1.6, there: 1 };
    },
    /** All rings back inside the closed lock. */
    nest() { for (const ring of rings) ring.now = null; },

    /** `view` turns pixels into places in the scene: `{ width, height, portrait, project, rayAt, pixelsPerUnit }`. */
    step({ dt, clock, apart, pointer, view }) {
      const nested = view.project(NESTED_AT);
      const spread = apart * apart * (3 - 2 * apart);
      const follow = 1 - FOLLOW ** dt;
      rings.forEach((ring, i) => {
        ring.now ??= nowOf(ring.goal);
        const { now, goal } = ring;
        for (const name of Object.keys(now)) now[name] += (goal[name] - now[name]) * follow;
        ring.near += (attention(ring, i, pointer) - ring.near) * (1 - NEAR_FOLLOW ** dt);
        ring.press *= PRESS_FADE ** dt;

        const wave = invitation(i, clock);
        const glow = now.glow + ring.inviting * (0.34 + 0.76 * wave) * (1 - ring.near) + ring.near * 0.85;
        ring.turn += dt * (0.10 + now.glow * 1.5 + ring.near * 0.9) * (i % 2 ? -1 : 1);

        const nestedSize = view.height * NESTED_SIZE * (1 - i * NESTED_STEP);
        const grown = 1 + 0.13 * ring.near + 0.035 * ring.inviting * wave - 0.13 * ring.press;
        const size = (nestedSize + (now.size - nestedSize) * spread) * grown;
        const x = nested[0] + (now.x * view.width - nested[0]) * spread;
        const y = nested[1] + (now.y * view.height - nested[1]) * spread - now.size * 0.09 * ring.near;
        ring.at = { x, y, size };

        const centre = view.rayAt(x / view.width, y / view.height, PLANE);
        const towardsCamera = view.portrait ? -Math.atan2(centre[1], PLANE) : Math.atan2(centre[0], PLANE);
        place.set([...centre, size / view.pixelsPerUnit(PLANE)], i * 4);
        state.set([Math.min(1.15, glow), now.there, now.shut, ring.turn], i * 4);
        yaw[i] = (now.yaw * (1 - 0.72 * ring.near) + towardsCamera) * spread;
      });
    },
  };
}
