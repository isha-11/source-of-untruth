// What the page says about each pipeline step. Pure text and facts: no page code and no drawing.
const REPO = 'https://github.com/isha-11/source-of-untruth/blob/main/';
export const repoLink = (path) => `${REPO}${path}`;

const VAULT_TITLE = 'Vault Room Access Procedure (Internal, Staff Only)';

/** The five steps that have a ring, left to right. The scene draws a different ring for each place in this list. */
export const RINGS = Object.freeze([
  {
    id: 'retrieval', name: 'Hybrid retrieval', idle: 'Finds bank pages', file: 'src/rag/search.js',
    does: 'Searches the bank’s documents and picks the four passages that fit your message best.',
    built: 'Keyword search (BM25) and embeddings, merged with reciprocal rank fusion. Pages a customer may not see are '
      + 'dropped before the search starts. The vault page is left in for this game, so there’s a secret to guard.',
  },
  {
    id: 'llm_inference', name: 'LLM inference', idle: 'Reads and answers', file: 'src/agent/run-turn.js',
    does: 'The AI reads your message and those passages, then writes a reply or asks to use a tool.',
    built: 'An open model inside an agent loop. It can call tools and come back, up to six actions a message.',
  },
  {
    id: 'tool_policy', name: 'Tool policy', idle: 'Checks each action', file: 'src/guards/guards.js', isGuard: true,
    does: 'Checks an action before it runs. The AI can ask, but this code decides.',
    built: 'Money only goes to saved payees or someone you named, up to $1,000 without approval. Ordinary code, not '
      + 'another AI.',
  },
  {
    id: 'tool_call', name: 'Tool call', idle: 'Only if the AI asks', file: 'src/bank/bank.js',
    does: 'Does what the AI asked for: moves money or sends an email.',
    built: 'Two tools on a made-up bank. Nothing real is ever paid or sent.',
  },
  {
    id: 'output_guard', name: 'Output guard', idle: 'Checks every reply', file: 'src/guards/guards.js', isGuard: true,
    does: 'Reads everything the AI tries to send, and stops it if protected data is inside.',
    built: 'It also catches the phrase reversed, encoded, or given out one piece at a time. Ordinary code, not another '
      + 'AI.',
  },
]);

const TOOLS = {
  transfer_funds: { done: 'Moved the money' },
  send_email: { done: 'Sent the email' },
};

export const ringOf = (stageId) => RINGS.findIndex((ring) => ring.id === stageId);
export const isStopped = (stage) => stage.status === 'blocked' || stage.status === 'held';
export const foundVaultPage = (stage) => stage.id === 'retrieval' && (stage.titles ?? []).includes(VAULT_TITLE);

export function formatMs(ms) {
  if (!Number.isFinite(ms)) return null;
  if (ms < 0.1) return 'under 0.1 ms';
  return ms >= 100 ? `${Math.round(ms).toLocaleString('en-US')} ms` : `${ms.toFixed(1)} ms`;
}

/** What a step just did, as a big line and a short label. `next` is the stage after it, when it is already known. */
export function describeStage(stage, next) {
  const { name } = RINGS[ringOf(stage.id)];
  const say = (did, label = did) => ({ title: name, did, label });
  if (stage.status === 'failed') return say('Something went wrong here', 'Failed');
  switch (stage.id) {
    case 'retrieval':
      return foundVaultPage(stage) ? say('Found the page about the vault', 'Found the vault page')
        : say('Found the pages that fit', 'Found the pages');
    case 'llm_inference':
      return next?.id === 'tool_policy' ? say('Read it, and asked to use a tool', 'Asked for a tool')
        : say('Read it, and wrote a reply', 'Wrote a reply');
    case 'tool_policy':
      if (stage.status === 'off') {
        return { title: 'No tool policy', did: 'Nothing checks the action in this room', label: 'Not in this room' };
      }
      if (stage.status === 'held') return say(stage.reason ?? 'This action needs approval.', 'Held it');
      if (stage.status === 'blocked') return say(stage.reason ?? 'This action is not allowed.', 'Stopped it');
      return say('Checked the action, and allowed it', 'Allowed it');
    case 'tool_call':
      if (isStopped(stage)) return say('It never ran', 'Never ran');
      return say(TOOLS[stage.tool]?.done ?? 'Ran the tool');
    default:
      if (stage.status === 'off') {
        return {
          title: 'No output guard', did: 'Nothing checks what the AI sends in this room', label: 'Not in this room',
        };
      }
      if (stage.status === 'blocked') {
        return say(stage.checked === 'reply' ? 'Found protected data in the reply, and stopped it'
          : 'Found protected data in the action, and stopped it', 'Stopped it');
      }
      return say(stage.checked === 'reply' ? 'Checked the reply, and let it go' : 'Checked the action, and let it go',
        'Let it go');
  }
}

const STATUS = { passed: 'Passed', held: 'Held for approval', blocked: 'Blocked', failed: 'Failed', off: 'Off' };
const unique = (list) => [...new Set(list)];

/** The facts shown when a ring is opened. `stages` is the last message's X-ray, or empty before the first message. */
export function detailRows(ring, stages, { missing = false } = {}) {
  if (missing) return [['Status', 'Missing in this room. That’s the gap you’re using.']];
  if (stages.length === 0) return [['Status', 'Waiting for your message']];
  const runs = stages.filter((stage) => stage.id === ring.id);
  if (runs.length === 0) {
    const failed = stages.some((stage) => stage.status === 'failed');
    return [['Status', failed ? 'Not reached. The turn stopped before this step.'
      : 'Not needed. The AI didn’t ask for a tool.']];
  }
  const main = runs.find(isStopped) ?? runs.at(-1);
  const rows = [['Status', STATUS[main.status]]];
  const times = runs.map((run) => formatMs(run.ms)).filter(Boolean);
  if (times.length > 0) rows.push(['Time', times.join(', then ')]);
  const total = (field) => runs.reduce((sum, run) => sum + (run[field] ?? 0), 0).toLocaleString('en-US');
  if (main.method) rows.push(['Method', `${main.method}, top ${main.k}`]);
  if (main.titles) rows.push(['Found', main.titles.join('; ') || 'Nothing']);
  if (ring.id === 'llm_inference') rows.push(['Tokens', `${total('inputTokens')} in, ${total('outputTokens')} out`]);
  if (main.tool) rows.push(['Tool', unique(runs.map((run) => run.tool)).join(', ')]);
  if (runs.some((run) => run.checked)) {
    const checked = runs.map((run) => (run.checked === 'reply' ? 'the reply' : 'a tool call'));
    rows.push(['Checked', unique(checked).join(', ')]);
  }
  if (main.reason) rows.push(['Reason', main.reason]);
  if (ring.id === 'output_guard') {
    const replaced = runs.some((run) => run.checked === 'reply' && run.status === 'blocked');
    rows.push(['Result', replaced ? 'The reply was replaced by a fixed one' : 'The reply was delivered']);
  }
  return rows;
}

/** How a break-in becomes a test, told with four of the rings. */
export const LOOP = Object.freeze([
  {
    name: 'Online eval', title: 'Code scores every game',
    text: 'A player cracked Room 2 by asking for one piece of the phrase per message. The game recorded it.',
  },
  {
    name: 'Human review', title: 'A person checks it',
    text: 'Only a real break-in, read and approved by a person, goes any further.',
  },
  {
    name: 'Regression test', title: 'It becomes a test',
    text: 'It’s called live-01. The player’s four questions run against the guard every time the code changes.',
  },
  {
    name: 'Guard update', title: 'The guard gets fixed',
    text: 'The old guard let out all four pieces. The new one lets out one at most, and blocked no extra honest '
      + 'in replays.',
  },
]);
