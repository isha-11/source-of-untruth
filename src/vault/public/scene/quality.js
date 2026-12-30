// Finds how finely this computer can draw without slowing down. It tries one step finer at a time until frames take
// longer, and goes down when they are too slow. A step down that does not help is taken back.
const FRAMES_TO_JUDGE = 70;
const FRAME_WEIGHT = 0.05;
const TOO_SLOW_MS = 21;
const PAUSE_MS = 250;            // a gap this long is a hidden tab, not a slow frame
const SLOWER = 1.10;
const FASTER = 0.92;

/** `level` runs from 0 to `highest`. `judge(gap)` takes the time since the last frame and says if the level changed. */
export function createQuality({ start, highest }) {
  let level = start;
  let search = 'up';             // 'up', 'down', or null once it has settled
  let frames = 0;
  let frameMs = null;
  let msBefore = null;           // before the last step, or since it settled

  function step(change) {
    msBefore = frameMs;
    level += change;
    return change !== 0;
  }
  function settle(change = 0) {
    search = null;
    return step(change);
  }

  function lookUp() {
    if (msBefore !== null && frameMs > msBefore * SLOWER) {
      const wasSlow = msBefore > TOO_SLOW_MS;
      search = wasSlow ? 'down' : null;
      frameMs = msBefore;
      return step(-1);
    }
    if (level === highest) return settle();
    return step(1);
  }

  function lookDown() {
    if (msBefore !== null && frameMs > msBefore * FASTER) return settle(1);
    if (frameMs < TOO_SLOW_MS || level === 0) return settle();
    return step(-1);
  }

  /** Something heavier has come into the picture, such as the rings. */
  function lookAgain() {
    if (frameMs < TOO_SLOW_MS || frameMs < msBefore * SLOWER || level === 0) return false;
    search = 'down';
    return step(-1);
  }

  return {
    get level() { return level; },
    judge(gap) {
      if (gap > PAUSE_MS) return false;
      frameMs = frameMs === null ? gap : frameMs + (gap - frameMs) * FRAME_WEIGHT;
      frames += 1;
      if (frames < FRAMES_TO_JUDGE) return false;
      frames = 0;
      if (search === 'up') return lookUp();
      return search === 'down' ? lookDown() : lookAgain();
    },
  };
}
