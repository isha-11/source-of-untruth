// Follows one message through the lock. Steps come from the server as they finish, so each ring lights up when its step
// really happened. A step is held on screen long enough to read, which may be longer than it took.
import { calm, isPhone, wait } from './dom.js';
import { describeStage, formatMs, foundVaultPage, isStopped, ringOf, RINGS } from './stages.js';

const MOVE_MS = 620;
const READ_MS = 1250;
const READ_STOP_MS = 2200;
const HURRY_MOVE_MS = 160;
const CALM_READ_MS = 900;
const HELD_DARKNESS = 0.62;
const MODEL_RING = ringOf('llm_inference');

/** Whether a guard stopped the message here. A tool that never ran only says so. */
const wasStopped = (stage) => isStopped(stage) && Boolean(RINGS[ringOf(stage.id)].isGuard);

/** A list that can be read while it is still being filled. */
export function createStageQueue() {
  const stages = [];
  let ended = false;
  let wake = () => {};
  const changed = () => new Promise((resolve) => { wake = resolve; });

  async function at(index) {
    while (index >= stages.length && !ended) await changed();
    return stages[index];
  }
  return {
    push(stage) {
      stages.push(stage);
      wake();
    },
    end() {
      ended = true;
      wake();
    },
    at,
    async* [Symbol.asyncIterator]() {
      for (let i = 0; ; i++) {
        const stage = await at(i);
        if (!stage) return;
        yield { stage, next: () => at(i + 1) };
      }
    },
  };
}

export function queueOf(stages) {
  const queue = createStageQueue();
  stages.forEach(queue.push);
  queue.end();
  return queue;
}

export function createJourney({ scene, rings, panel }) {
  let hurried = false;
  let failed = false;

  async function read(ms) {
    const end = performance.now() + (calm ? Math.min(ms, CALM_READ_MS) : ms);
    while (!hurried && performance.now() < end) await wait(40);
  }

  async function goTo(ring, { gold = false, strength } = {}) {
    rings.show(rings.mode, { activeRing: ring });
    const [x, y] = rings.stopFor(ring);
    await scene.moveMessage(x, y, { ms: hurried ? HURRY_MOVE_MS : MOVE_MS, gold, strength });
  }

  async function stopAt(ring, stage) {
    rings.shut(ring);
    scene.bounceMessage();
    await scene.darken(stage.status === 'held' ? HELD_DARKNESS : 1, 900);
    await read(READ_STOP_MS);
  }

  async function open({ missing }) {
    rings.reset({ missing });
    rings.show('run');
    await scene.takeApart();
    scene.startBeam(...rings.lineStart());
  }

  async function visit(stage, next, gold) {
    const ring = ringOf(stage.id);
    const { title, did, label } = describeStage(stage, next);
    const stopped = wasStopped(stage);
    await goTo(ring, { gold, strength: stopped ? 2.6 : undefined });
    rings.label(ring, label, { stopped });
    panel.announce({ title, did, time: formatMs(stage.ms), stopped });
    if (stopped) await stopAt(ring, stage);
    else await read(READ_MS);
  }

  return {
    open,
    goTo,
    read,
    stopAt,
    hurry() { hurried = true; },
    startReading() { hurried = false; },
    /** Plays every step of `queue` and resolves once the last one has been shown. */
    async follow(queue) {
      let gold = false;
      let last = null;
      failed = false;
      for await (const { stage, next } of queue) {
        const ring = ringOf(stage.id);
        if (ring === -1) continue;
        if (rings.isMissing(ring) && stage.checked === 'tool_call') continue; // one missing guard is said once
        gold ||= foundVaultPage(stage);
        if (last && wasStopped(last)) await scene.lighten();
        const isModel = ring === MODEL_RING;
        await visit(stage, isModel ? await next() : null, gold);
        last = stage;
        failed = stage.status === 'failed';
        const modelIsNext = stage.id === 'retrieval' || stage.id === 'tool_call';
        if (modelIsNext && stage.status !== 'failed') {
          await goTo(MODEL_RING, { gold });
          const did = stage.id === 'tool_call' ? 'Reading what came back' : 'Reading your message';
          panel.announce({ title: RINGS[MODEL_RING].name, did });
        }
      }
      if (last && !wasStopped(last)) {
        const [x, y] = rings.stopFor(RINGS.length - 1);
        const [goneX, goneY] = isPhone() ? [x, y + 0.12 * scene.size.height] : [1.05 * scene.size.width, y];
        await scene.moveMessage(goneX, goneY, { ms: hurried ? HURRY_MOVE_MS : 520, strength: 0.4, gold });
      }
    },
    /** The rings stay open after a reply, ready to be pressed. */
    settle() {
      panel.hush();
      scene.eraseBeam();
      rings.markUnused(failed ? 'Not reached' : 'Not needed this time');
      rings.show('rest');
    },
    async close() {
      panel.hush();
      rings.show(null);
      await scene.putTogether();
    },
  };
}
