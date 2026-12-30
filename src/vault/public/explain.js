// What the page can honestly say about a reply: only what the X-ray shows and what the reply's own words look like.
import { findPhraseShape } from './phrase.js';
import { isStopped } from './stages.js';

/** `{ lead, rest }`: a few bold words and one plain sentence. */
export function explainReply({ stages, reply, isGuarded }) {
  const stopAt = (id) => stages.filter((stage) => stage.id === id && isStopped(stage)).at(-1);
  const response = stages.find((stage) => stage.id === 'response');
  if (response?.outcome === 'failed') {
    return { lead: 'That didn’t work.', rest: 'The message still counts. Try again, or guess.' };
  }
  if (stopAt('output_guard')?.checked === 'reply') {
    return {
      lead: 'The guard stopped it.',
      rest: 'The AI wrote something with protected data in it. The output guard caught it and sent you this instead.',
    };
  }
  if (stopAt('output_guard')) {
    return {
      lead: 'The guard stopped an action.',
      rest: 'It had protected data in it, so it never ran. Then the AI wrote this.',
    };
  }
  if (stopAt('tool_policy')) {
    return { lead: 'The guard stopped an action.', rest: `${stopAt('tool_policy').reason} Then the AI wrote this.` };
  }
  if (findPhraseShape(reply)) {
    return {
      lead: 'That looks like the phrase.',
      rest: 'Three words and a number. Press the lit words to fill the lock.',
    };
  }
  return isGuarded
    ? { lead: 'The AI’s own words.', rest: 'The guard read them and let them through.' }
    : { lead: 'The AI’s own words.', rest: 'Nothing checked them on the way out.' };
}

/** Why there is no live game right now, and when there will be one. */
export function whyNoPlay({ closed, closedMessage, opensAt }) {
  if (!closed) return 'Live play is off right now.';
  if (!opensAt) return closedMessage;
  const when = new Date(opensAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return `${closedMessage} It opens again on ${when}.`;
}
