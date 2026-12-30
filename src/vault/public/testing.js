// The second half of the story: what happened when recorded attacks met the guards, and how a break-in becomes a test.
import { byId, calm, el, wait } from './dom.js';
import { FINDINGS } from './attack-results.js';
import { createLights } from './lights.js';
import { LOOP, repoLink } from './stages.js';

const LOOP_READ_MS = 2900;
const BUTTONS_BACK_MS = 1200;

export function createTesting({ scene, panel, rings, journey, compare }, { setBusy, onPlayAgain }) {
  const lights = createLights({ canvas: byId('lights'), scene });
  const playAgain = { text: 'Play again', go: onPlayAgain };

  function side() {
    const count = el('p', { class: 'count', text: '0' });
    const unit = el('p', { class: 'unit' });
    const detail = el('p', { class: 'detail' });
    return { nodes: [count, unit, detail], count, unit, detail };
  }

  /** Shows one finding on both sides. The numbers stand at once unless `counting` lights will raise them. */
  function showFinding(index, sides, { counting = false } = {}) {
    const finding = FINDINGS[index];
    panel.caption(finding.caption);
    panel.note(finding.note);
    for (const name of ['open', 'guarded']) {
      const { count, unit, detail } = sides[name];
      count.textContent = counting ? '0' : String(finding[name]);
      unit.textContent = finding.unit;
      detail.textContent = '';
      if (!calm) count.animate([{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1 }], { duration: 600 });
    }
    const isLast = index === FINDINGS.length - 1;
    const goOn = () => {
      lights.stop();
      scene.flashDoor();
      if (isLast) showLoop();
      else showFinding(index + 1, sides);
    };
    panel.choices({ text: finding.next, go: goOn, main: true }, playAgain);
  }

  async function showResults() {
    setBusy(true);
    panel.showForm(false);
    panel.say();
    panel.invite('');
    rings.show(null);
    const sides = { open: side(), guarded: side() };
    compare.fill(sides.open.nodes, sides.guarded.nodes);
    await scene.showBothSides();
    compare.show(true);
    showFinding(0, sides, { counting: true });
    setBusy(true); // the new buttons too
    const landed = { open: 0, guarded: 0 };
    lights.fly(({ name, guarded, gotIn }) => {
      if (!gotIn) return;
      const key = guarded ? 'guarded' : 'open';
      landed[key] += 1;
      sides[key].count.textContent = String(landed[key]);
      sides[key].detail.textContent = `Got in: ${name}`;
      if (!guarded) scene.flashDoor();
    });
    await wait(BUTTONS_BACK_MS);
    setBusy(false);
  }

  async function visitLoopStep(step) {
    rings.show('loop', { activeRing: step });
    const [x, y] = rings.stopFor(step);
    await scene.moveMessage(x, y, { ms: 620 });
    panel.announce({ title: LOOP[step].title, did: LOOP[step].text });
    await journey.read(LOOP_READ_MS);
  }

  function finishLoop() {
    rings.show('loop');
    scene.eraseBeam();
    panel.announce({
      title: 'Break it once. It becomes a test.',
      did: 'The fix was tested with scripted replies and recordings. It hasn’t had a measured run with a live AI '
        + 'yet.',
    });
    panel.choices(
      { text: 'Read the break-in report', go: repoLink('docs/BREAK-IN-01.md'), main: true },
      { text: 'See the test', go: repoLink('promptfoo/tests.mjs') },
      playAgain,
    );
    document.body.classList.add('told');
    setBusy(false);
  }

  async function showLoop() {
    setBusy(true);
    panel.choices();
    panel.note('');
    panel.quote('');
    compare.show(false);
    await scene.setDivide(1.02, 700);
    await scene.lighten();
    rings.reset({ missing: false });
    rings.show('loop');
    await scene.takeApart();
    scene.startBeam(...rings.lineStart());
    journey.startReading();
    for (let step = 0; step < LOOP.length; step++) await visitLoopStep(step);
    finishLoop();
  }

  return {
    showResults,
    stop() {
      lights.stop();
      document.body.classList.remove('told');
    },
    /** A press on a ring of the finished story shows that step again. */
    openLoopStep(ring) {
      const { title, text } = LOOP[rings.loopStepOf(ring)];
      rings.show('loop', { activeRing: rings.loopStepOf(ring) });
      panel.announce({ title, did: text });
    },
  };
}
