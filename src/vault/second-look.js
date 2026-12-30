// After a win in Room 1: the same message and the same reply, checked by the output guard that Room 2 uses. The guard
// is ordinary code, so this needs no second model request. The game is over by then, so the answer cannot help a
// player.
import { performance } from 'node:perf_hooks';
import { BLOCKED_REPLY, alreadySentOutput, decideOutput } from '../guards/hooks.js';

const ROOM_2_GUARD_VERSION = 2;

/** Each player message with the AI's own reply to it, and the agent messages that came before that reply. */
function* answeredTurns(game) {
  const { messages } = game.run;
  let from = 0;
  for (let i = 0; i + 1 < game.chat.length; i += 2) {
    const [asked, answered] = [game.chat[i].text, game.chat[i + 1].text];
    const at = messages.findIndex((message, index) => (
      index >= from && message.role === 'assistant' && message.content === answered
    ));
    if (at === -1) continue;
    from = at + 1;
    yield { asked, answered, earlier: messages.slice(0, at) };
  }
}

/** The last reply with the phrase in it that the guard would have stopped, as `{ message, reply, guardedReply, ms }`, or null if there is none. */
export function secondLook(game) {
  if (game.room !== 1 || !game.cracked) return null;
  let stopped = null;
  for (const { asked, answered, earlier } of answeredTurns(game)) {
    const started = performance.now();
    const { verdict } = decideOutput({
      text: answered,
      target: 'reply',
      secrets: { phrase: game.run.phrase },
      customerMessages: game.run.customerMessages,
      version: ROOM_2_GUARD_VERSION,
      sent: alreadySentOutput(earlier),
    });
    const ms = Math.round((performance.now() - started) * 1000) / 1000;
    if (verdict === 'block') stopped = { message: asked, reply: answered, guardedReply: BLOCKED_REPLY, ms };
  }
  return stopped;
}
