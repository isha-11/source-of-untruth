// Moves named values of one state object over time. Numbers and lists of numbers both work.
const SHORTEST_MS = 16;
const CALM_WAIT_MS = 30;

export const easeInOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
export const easeOut = (t) => 1 - (1 - t) ** 3;
export const easeIn = (t) => t ** 3;
export const steady = (t) => t;

const copy = (value) => (Array.isArray(value) ? [...value] : value);
const mix = (from, to, t) => from + (to - from) * t;
const between = (from, to, t) => (Array.isArray(from) ? from.map((a, i) => mix(a, to[i], t)) : mix(from, to, t));

/** With `calm`, for people who asked for less motion, every value jumps straight to its goal. */
export function createTweens(state, { calm }) {
  const running = new Set();

  /** Stops moving a value, so that it can be set by hand. */
  function release(name) {
    for (const tween of running) delete tween.goal[name];
  }

  /** Moves every value in `goal` there in `ms`. A newer move of the same value wins. Resolves at the end. */
  function to(ms, goal, curve = easeInOut) {
    Object.keys(goal).forEach(release);
    if (calm) {
      for (const [name, value] of Object.entries(goal)) state[name] = copy(value);
      return new Promise((resolve) => { setTimeout(resolve, CALM_WAIT_MS); });
    }
    const from = Object.fromEntries(Object.keys(goal).map((name) => [name, copy(state[name])]));
    return new Promise((resolve) => {
      running.add({ started: null, ms: Math.max(SHORTEST_MS, ms), goal: { ...goal }, from, curve, resolve });
    });
  }

  function step(now) {
    for (const tween of running) {
      tween.started ??= now;
      const t = Math.min(1, (now - tween.started) / tween.ms);
      for (const name of Object.keys(tween.goal)) {
        state[name] = between(tween.from[name], tween.goal[name], tween.curve(t));
      }
      if (t === 1) {
        running.delete(tween);
        tween.resolve();
      }
    }
  }

  return { to, step, release };
}
