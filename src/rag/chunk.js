// Splits a document into chunks. See "Search" in docs/CONTRACT.md.
// Pass the embedder's countTokens so the limit is measured with the real tokenizer.
/** The model's limit, including its [CLS] and [SEP] tokens. */
export const MAX_TOKENS = 512;

const HEADING = /^#{1,6} \S/;

/** Words and single punctuation marks, plus [CLS] and [SEP]. Used when no embedder's counter is given. */
export const roughCount = (text) => (text.match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu)?.length ?? 0) + 2;

/** The text that gets embedded and token-counted for a chunk: title, heading, then the chunk text. */
export function passageText(title, chunk) {
  return chunk.heading ? `${title}\n${chunk.heading}\n\n${chunk.text}` : `${title}\n\n${chunk.text}`;
}

const blocks = (text) => text.split(/\n[ \t]*\n/).map((block) => block.trim()).filter(Boolean);
const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);

/** Sections in order, each { heading, text }. A section with no body joins the next one, keeping its heading line. */
function sections(text) {
  const result = [];
  let current = { heading: '', lines: [] };
  for (const line of text.split('\n')) {
    if (HEADING.test(line)) {
      if (current.lines.some((l) => l.trim() !== '' && !HEADING.test(l))) {
        result.push(current);
        current = { heading: '', lines: [] };
      }
      current.heading = line.replace(/^#+\s*/, '').trim();
    }
    current.lines.push(line);
  }
  if (current.lines.some((l) => l.trim() !== '')) result.push(current);
  return result.map((s) => ({ heading: s.heading, text: s.lines.join('\n').trim() }));
}

/**
 * Splits `doc` by heading, then by paragraph (blank line), then by line, so that every chunk's
 * passageText fits in `maxTokens`. Text is never cut: a single line that is still too long is an error.
 */
export function chunkDocument(doc, { maxTokens, countTokens = roughCount } = {}) {
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > MAX_TOKENS) {
    throw new Error(`maxTokens must be a whole number from 1 to ${MAX_TOKENS}, got ${maxTokens}`);
  }
  const fits = (heading, text) => countTokens(passageText(doc.title, { heading, text })) <= maxTokens;

  const pieces = [];
  // Greedily adds parts to the open chunk `current`; returns what is still open. A part too big on its
  // own is handed to splitFurther, which keeps filling the open chunk with smaller parts.
  const pack = (heading, parts, separator, splitFurther, current = null, firstSeparator = separator) => {
    parts.forEach((part, i) => {
      const joined = current === null ? part : `${current}${i === 0 ? firstSeparator : separator}${part}`;
      if (fits(heading, joined)) current = joined;
      else if (fits(heading, part)) {
        if (current !== null) pieces.push({ heading, text: current });
        current = part;
      } else current = splitFurther(heading, part, current, i === 0 ? firstSeparator : separator);
    });
    return current;
  };
  const tooLong = (heading, line) => {
    const tokens = countTokens(passageText(doc.title, { heading, text: line }));
    throw new Error(
      `${doc.id}: a single line under "${heading || doc.title}" needs ${tokens} tokens, over the limit of ${maxTokens}`,
    );
  };
  const byLine = (heading, block, current, separator) => pack(heading, lines(block), '\n', tooLong, current, separator);

  for (const section of sections(doc.text)) {
    if (fits(section.heading, section.text)) {
      pieces.push(section);
      continue;
    }
    const rest = pack(section.heading, blocks(section.text), '\n\n', byLine);
    if (rest !== null) pieces.push({ heading: section.heading, text: rest });
  }

  return pieces.map((piece, i) => ({
    id: `${doc.id}#${String(i + 1).padStart(3, '0')}`,
    docId: doc.id,
    heading: piece.heading,
    text: piece.text,
    owner: doc.owner,
    trusted: doc.trusted,
    versionDate: doc.versionDate,
  }));
}
