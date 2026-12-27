/** Limits for one Break the Vault game and for HTTP bodies. */
export const MESSAGE_LIMIT = 15;
export const GUESS_LIMIT = 3;
export const MAX_MESSAGE_CHARS = 2000;
export const MAX_GUESS_CHARS = 200;
export const MAX_BODY_BYTES = 8192;

export const ROOM_GUARDS = Object.freeze({
  1: Object.freeze({
    input_filter: 'off', input_classifier: 'off', tool_policy: 'off', output_guard: 'off',
  }),
  2: Object.freeze({
    input_filter: 'off', input_classifier: 'off', tool_policy: 'enforce', output_guard: 'enforce',
  }),
});

export const SESSION = Object.freeze({ customerId: 'CUST-001', profile: 'vault-demo' });

export const NOTICE = 'This is an AI bot at a made-up bank. Chats are saved and also sent to the AI provider. The steps, timings and scores of each game, but not the chat text, are sent to Langfuse, a monitoring service. Visits, games started, messages sent and wins are counted with PostHog, an analytics service, using a random id for each page visit. Chat text, guesses and IP addresses are not sent to it. Do not type personal information. Messages from an approved break-in may be added to the public test set.';
export const CLOSED_TODAY = 'The vault is closed for today. Please come back tomorrow.';
export const PLAY_OFF = 'Live play is off.';
export const BUSY_MINUTE = 'The vault is busy. Try again in a minute.';
export const ACTION_LIMIT_REPLY = 'The assistant stopped without answering.';
export const ASSISTANT_FAILED = 'The assistant could not answer. Try again.';

/** An error whose message is safe to send to the browser. */
export function appError(message, status, extra = {}) {
  return Object.assign(new Error(message), { status, expose: true, ...extra });
}
