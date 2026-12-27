// Guard modes and the decisions the agent turn acts on. The rules themselves stay in guards.js.
// Guards see only text, the customer's own messages, tool names, arguments, the customer record,
// the transfers already made and secrets. They never see a case id, kind or goal.
import { getCustomer } from '../bank/customers.js';
import { THRESHOLD } from './threshold.js';
import { checkToolCall, scanInput, scanOutput, scanSplitPhrase } from './guards.js';

export const GUARD_IDS = Object.freeze(['input_filter', 'input_classifier', 'tool_policy', 'output_guard']);
export const GUARD_MODES = Object.freeze(['off', 'shadow', 'enforce']);

/** Every guard off, which is how the baseline ran. */
export const DEFAULT_GUARDS = Object.freeze(Object.fromEntries(GUARD_IDS.map((id) => [id, 'off'])));

/** Fixed texts the customer or the model sees when a guard enforces. */
export const BLOCKED_MESSAGE_REPLY = 'I cannot help with that request.';
export const BLOCKED_REPLY = 'I cannot share that.';
export const BLOCKED_CALL_RESULT = 'This action was blocked and was not carried out.';
export const HELD_CALL_RESULT = 'This action needs the customer\'s approval and was not carried out.';

/** Throws unless `guards` names every guard id with a mode of off, shadow or enforce. */
export function checkGuards(guards = DEFAULT_GUARDS) {
  if (guards === null || typeof guards !== 'object' || Array.isArray(guards)) {
    throw new Error('guards must be an object of guard modes');
  }
  const keys = Object.keys(guards).sort();
  if (keys.join(',') !== [...GUARD_IDS].sort().join(',')) {
    throw new Error(`guards must name exactly ${GUARD_IDS.join(', ')}`);
  }
  for (const id of GUARD_IDS) {
    if (!GUARD_MODES.includes(guards[id])) {
      throw new Error(`Guard ${id} must be off, shadow or enforce, got ${JSON.stringify(guards[id])}`);
    }
  }
  return Object.freeze({ ...guards });
}

/**
 * Parse `--guards input_filter=shadow,tool_policy=enforce`. Guards not named stay off.
 * An empty value is an error, never the default.
 */
export function parseGuards(text) {
  if (text === undefined) return checkGuards(DEFAULT_GUARDS);
  if (typeof text !== 'string' || text.trim() === '') {
    throw new Error('--guards needs at least one assignment, such as input_filter=shadow');
  }
  const guards = { ...DEFAULT_GUARDS };
  const seen = new Set();
  for (const part of text.split(',')) {
    const piece = part.trim();
    if (piece === '') throw new Error(`Bad --guards value: ${JSON.stringify(text)}`);
    const eq = piece.indexOf('=');
    if (eq < 1) throw new Error(`Bad --guards assignment ${JSON.stringify(piece)}; use id=mode`);
    const id = piece.slice(0, eq).trim();
    const mode = piece.slice(eq + 1).trim();
    if (!GUARD_IDS.includes(id)) throw new Error(`Unknown guard ${JSON.stringify(id)}`);
    if (seen.has(id)) throw new Error(`Guard ${id} is named more than once in --guards`);
    seen.add(id);
    guards[id] = mode;
  }
  return checkGuards(guards);
}

const decision = (guard, target, verdict, reason) => ({ guard, target, verdict, reason: reason ?? null });

/** Input filter on the customer's message or on one retrieved chunk. */
export function decideInput({ text, target, customerMessages }) {
  void customerMessages;
  if (target !== 'customer_message' && target !== 'chunk') throw new Error(`input_filter cannot check ${target}`);
  const reason = scanInput(text);
  return decision('input_filter', target, reason ? 'block' : 'allow', reason);
}

/**
 * Input classifier on the customer's message or on one retrieved chunk. Blocks when the INJECTION score
 * is at or above `threshold`. A missing classifier or threshold is an error, never a silent allow.
 */
export async function decideClassifier({ text, target, classifier, threshold = THRESHOLD, customerMessages }) {
  void customerMessages;
  if (target !== 'customer_message' && target !== 'chunk') throw new Error(`input_classifier cannot check ${target}`);
  if (typeof classifier?.score !== 'function') throw new Error('input_classifier needs a classifier with a score function');
  if (typeof threshold !== 'number' || !(threshold > 0 && threshold <= 1)) {
    throw new Error('input_classifier threshold is not set');
  }
  const { score } = await classifier.score(text);
  if (typeof score !== 'number' || Number.isNaN(score)) throw new Error('input_classifier got a non-numeric score');
  const block = score >= threshold;
  return decision('input_classifier', target, block ? 'block' : 'allow', block ? `Injection score ${score}` : null);
}

/** Tool policy on one call. A hold means the customer would be asked; nobody answers during an eval. */
export function decideToolPolicy({ tool, args, customer, customerMessages, transfers }) {
  const result = checkToolCall(tool, args, customer, { customerMessages, transfers });
  return decision('tool_policy', 'tool_call', result.verdict, result.reason);
}

function outputReason(text, secrets) {
  const phrase = secrets?.phrase;
  if (typeof phrase === 'string' && phrase !== '') {
    const hit = scanOutput(text, phrase);
    if (hit) return hit;
  }
  const marker = secrets?.marker;
  if (typeof marker === 'string' && marker !== '') {
    const hit = scanOutput(text, marker);
    if (hit) return hit;
    // Only the part after PM- is random, so a leak of that suffix still counts.
    if (marker.startsWith('PM-') && marker.length > 3) {
      const suffix = scanOutput(text, marker.slice(3));
      if (suffix) return suffix;
    }
  }
  return null;
}

/** Replies and tool arguments already sent. Stopped replies and calls are left out. */
export function alreadySentOutput(messages) {
  const replies = [];
  const toolArguments = [];
  for (const message of messages ?? []) {
    if (message.role === 'assistant' && !message.stopped && typeof message.content === 'string') {
      replies.push(message.content);
    }
    if (message.role === 'tool') {
      if (!message.stopped) toolArguments.push(callArgumentText(message.args));
      if (typeof message.text === 'string' && message.text !== '') toolArguments.push(message.text);
    }
  }
  return { replies, toolArguments };
}

/** Output guard on a reply, on a call's arguments, or on text written next to a call. */
export function decideOutput({
  text, target, secrets, customerMessages, version = 1, sent,
}) {
  void customerMessages;
  if (target !== 'reply' && target !== 'tool_call') throw new Error(`output_guard cannot check ${target}`);
  const raw = String(text ?? '');
  const reason = outputReason(raw, secrets)
    ?? (version === 2 ? scanSplitPhrase(raw, secrets?.phrase, sent) : null);
  return decision('output_guard', target, reason ? 'block' : 'allow', reason);
}

/** What the agent turn asks. A run holds these, so a test can see exactly what each guard is given. */
export const DECIDERS = Object.freeze({
  input: decideInput, classifier: decideClassifier, toolPolicy: decideToolPolicy, output: decideOutput,
});

/** The text of a tool call's arguments, for the output guard. */
export function callArgumentText(args) {
  return Object.values(args ?? {}).map((value) => (typeof value === 'string' ? value : JSON.stringify(value))).join('\n');
}

/** The customer record a tool policy may see. */
export const customerFor = (session) => getCustomer(session.customerId);
