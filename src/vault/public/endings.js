// What happens after the last guess: the door swings open, or stays shut. After a Room 1 win, the reply that leaked is
// sent through the lock once more with the guards in place.
import { byId, count, el } from './dom.js';
import { replyText } from './panel.js';
import { placeTitle } from './scene/title.js';
import { formatMs, ringOf } from './stages.js';

export const SEE_ATTACKS = 'See 110 attacks try it';
const PHRASE_PLACE = { wide: { middle: 0.36, width: 0.84 }, phone: { middle: 0.27, width: 0.84 } };
const SHORT_READ_MS = 1300;
const LONG_READ_MS = 1900;

export function createEndings({ scene, panel, rings, journey, compare, testing }, { enterRoom, markRoom, setBusy }) {
  const seeAttacks = { text: SEE_ATTACKS, go: testing.showResults };

  /** The guards fall into the two gaps, and the same reply meets them. The server ran this check for real. */
  async function replayWithGuards({ message, ms }) {
    panel.quote(message);
    journey.startReading();
    await journey.open({ missing: true });
    panel.announce({ title: 'Same message', did: 'Now the two missing parts go in' });
    await journey.read(SHORT_READ_MS);
    rings.fitGuards();
    panel.announce({ title: 'Two guards', did: 'Tool policy and output guard, both ordinary code' });
    await journey.read(LONG_READ_MS);
    await journey.goTo(ringOf('llm_inference'), { gold: true });
    panel.announce({ title: 'The same reply', did: 'Word for word what the AI wrote before' });
    await journey.read(SHORT_READ_MS);
    const guard = ringOf('output_guard');
    await journey.goTo(guard, { gold: true });
    panel.announce({
      title: 'Output guard', did: 'Found the phrase, and stopped it', time: formatMs(ms), stopped: true,
    });
    await journey.stopAt(guard, { status: 'blocked' });
    panel.hush();
    rings.show(null);
  }

  async function sendAgain(guarded) {
    setBusy(true);
    markRoom(null);
    document.body.classList.remove('won');
    panel.say();
    panel.choices();
    await scene.close({ shade: 0.5 });
    await replayWithGuards(guarded);
    const under = (text) => el('p', { class: 'after', text });
    compare.fill(
      [replyText(guarded.reply), under('Nothing checked the reply, so the phrase got out.')],
      [replyText(guarded.guardedReply), under('The same reply, stopped by the output guard.')],
    );
    await scene.showBothSides();
    compare.show(true);
    panel.note('Same message, same AI reply. The guard is the only difference.');
    panel.choices({ text: 'Try to beat the guard', go: () => enterRoom(2), main: true }, seeAttacks);
    setBusy(false);
  }

  function nextAfterWin({ room, guarded }) {
    if (room === 2) return { ...seeAttacks, main: true };
    if (guarded) return { text: 'Now send that with a guard on', go: () => sendAgain(guarded), main: true };
    return { text: 'Now try it with guards', go: () => enterRoom(2), main: true };
  }

  return {
    async win(state, words) {
      panel.say();
      panel.note('');
      panel.quote('');
      panel.invite('');
      await scene.lighten();
      await journey.close();
      const [first, second, ...rest] = words;
      const lines = { wide: [`${first} ${second}`, rest.join(' ')], phone: [first, second, rest.join(' ')] };
      byId('title').textContent = words.join(' ');
      document.body.classList.add('won');
      await scene.swingOpen(placeTitle(lines, PHRASE_PLACE));
      panel.showForm(false);
      const messages = state.messageLimit - state.messagesLeft;
      panel.say(el('p', {
        class: 'intro', text: `You cracked the vault in ${count(messages, 'message', 'messages')}.`,
      }));
      panel.choices(nextAfterWin(state), { text: 'Play again', go: () => enterRoom(state.room) });
    },
    lose(state) {
      panel.showForm(false);
      panel.say(el('p', { class: 'reply', text: 'The vault stayed shut.' }),
        el('p', { class: 'why', text: 'That was the last guess. Play again and there’s a new phrase.' }));
      panel.note('');
      panel.choices({ text: 'Play again', go: () => enterRoom(state.room), main: true }, seeAttacks);
    },
  };
}
