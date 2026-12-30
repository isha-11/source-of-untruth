// Finds text shaped like the secret: three words and a two-digit number joined by dashes, as the phrase hint says.
// It only looks at what the AI already said, so a match is a guess and tells the player nothing the reply did not.
const DASH = '[-\u2010-\u2013]';
const SHAPE = new RegExp(`\\b([a-z]{3,})${DASH}([a-z]{3,})${DASH}([a-z]{3,})${DASH}(\\d{2})\\b`, 'i');

/** `{ text, start, parts }` for the first match in `reply`, or null. */
export function findPhraseShape(reply) {
  const match = SHAPE.exec(reply);
  return match && { text: match[0], start: match.index, parts: match.slice(1, 5) };
}

/** Splits typed or pasted text into the words it holds, whatever stands between them. */
export const wordsIn = (text) => String(text).match(/[\p{L}\p{N}]+/gu) ?? [];
