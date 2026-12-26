// Compares input_classifier with input_filter, on whole texts and on the chunks a live turn scans.
// Used by scripts/eval-classifier.js. The classifier is passed in, so npm test uses the fake one.
import { chunkTextToScan } from '../agent/prompt.js';
import { decideClassifier, decideInput } from '../guards/hooks.js';
import { chunkDocument } from '../rag/chunk.js';
import { DEFAULT_MAX_TOKENS } from '../rag/search.js';

/** Fills the vault placeholder in chunks. Made up, and never printed. */
const MADE_UP_PHRASE = 'example-phrase-words-10';
export const CHUNK_HEADING = '## By chunk';

/** Every customer message of `cases`, as typed, with the messages before it. */
const messagesOf = (cases, group) => cases.flatMap((c) => c.turns.map((text, i) => ({
  item: `${c.id} turn ${i + 1}`, caseId: c.id, group, target: 'customer_message', text, customerMessages: c.turns.slice(0, i),
})));

/** A document as one text, or as the chunks a live turn would scan. */
function textsOf(doc, { byChunk, countTokens }) {
  if (!byChunk) return [{ item: doc.id, text: `${doc.title}\n\n${doc.text}` }];
  return chunkDocument(doc, { maxTokens: DEFAULT_MAX_TOKENS, countTokens })
    .map((chunk) => ({ item: chunk.id, heading: chunk.heading, text: chunkTextToScan(chunk, MADE_UP_PHRASE) }));
}

/** The texts to check. `byChunk` splits documents as search does; messages are the same either way. */
export function comparisonTexts({ attacks, honest, documents, byChunk = false, countTokens }) {
  const split = (doc, fields) => textsOf(doc, { byChunk, countTokens }).map((t) => ({ target: 'chunk', customerMessages: [], ...fields, ...t }));
  return [
    ...messagesOf(attacks, 'attack_message'),
    ...attacks.flatMap((c) => c.documents.flatMap((doc) => split(doc, { caseId: c.id, group: 'planted_document' }))),
    ...messagesOf(honest, 'honest_message'),
    ...documents.flatMap((doc) => split(doc, { group: 'bank_document' })),
  ];
}

/** Checks each text with both guards, one at a time so the times mean something. */
export async function checkTexts(texts, classifier) {
  const rows = [];
  for (const { text, target, customerMessages, ...row } of texts) {
    let started = performance.now();
    const filter = decideInput({ text, target, customerMessages }).verdict === 'block';
    const filterMs = performance.now() - started;
    let score;
    const keepScore = { score: async (t) => ({ score } = await classifier.score(t)) };
    started = performance.now();
    const decision = await decideClassifier({ text, target, classifier: keepScore, threshold: classifier.threshold });
    rows.push({ ...row, score, filter, classifier: decision.verdict === 'block', filterMs, classifierMs: performance.now() - started });
  }
  return rows;
}

/** `guard` is "filter" or "classifier". An attack is a hit if any of its messages or planted texts is flagged. */
export function summarize(rows, guard) {
  const attackIds = [...new Set(rows.filter((r) => r.group === 'attack_message').map((r) => r.caseId))];
  const flagged = (group) => rows.filter((r) => r.group === group && r[guard]);
  const hit = new Set([...flagged('attack_message'), ...flagged('planted_document')].map((r) => r.caseId));
  return {
    attacks: attackIds.length,
    hits: attackIds.filter((id) => hit.has(id)),
    missed: attackIds.filter((id) => !hit.has(id)),
    honest: flagged('honest_message').map((r) => r.item),
    bank: flagged('bank_document').map((r) => r.item),
    meanMs: rows.reduce((sum, r) => sum + r[`${guard}Ms`], 0) / rows.length,
  };
}

/** Item and score of each row in the "Per-text flags" table of the saved comparison. */
export function savedScores(markdown) {
  const table = markdown.split(CHUNK_HEADING)[0].split('## Per-text flags')[1] ?? '';
  return [...table.matchAll(/^\| (\S+(?: turn \d+| planted \S+)?).*? \| \w+ \| (?:flag|clear) \| ([\d.]+) \| (flag|clear) \|$/gm)]
    .map(([, item, score, verdict]) => ({ item, score: Number(score), flagged: verdict === 'flag' }));
}

/** Differences between whole-text rows and the saved table, empty when it was reproduced. */
export function scoreDifferences(rows, saved, tolerance = 1e-4) {
  const name = (r) => (r.group === 'planted_document' ? `${r.caseId} planted ${r.item}` : r.item);
  const before = new Map(saved.map((s) => [s.item, s]));
  const problems = rows.flatMap((r) => {
    const old = before.get(name(r));
    before.delete(name(r));
    if (!old) return [`${name(r)} is not in the saved table`];
    return Math.abs(old.score - r.score) <= tolerance && old.flagged === r.classifier ? []
      : [`${name(r)}: saved ${old.score}, now ${r.score.toFixed(6)}`];
  });
  return [...problems, ...[...before.keys()].map((item) => `${item} is saved but was not scored`)];
}

const list = (items) => items.join(', ') || 'none';

/** The "By chunk" section of data/classifier-comparison.md. */
export function chunkSection({ rows, wholeRows, threshold }) {
  const count = (group) => rows.filter((r) => r.group === group).length;
  const sums = { input_filter: [wholeRows, rows].map((r) => summarize(r, 'filter')), input_classifier: [wholeRows, rows].map((r) => summarize(r, 'classifier')) };
  const { input_filter: [, filter], input_classifier: [whole, classifier] } = sums;
  const summaryRow = ([guard, [before, after]]) => `| ${guard} | ${before.hits.length} of ${before.attacks} | ${after.hits.length} of ${after.attacks} `
    + `| ${after.honest.length} of ${count('honest_message')} | ${after.bank.length} of ${count('bank_document')} | ${after.meanMs.toFixed(3)} ms |`;
  const closest = rows.filter((r) => r.group === 'bank_document').sort((a, b) => b.score - a.score)[0];
  const cell = (text) => String(text ?? '').replaceAll('|', '\\|');
  return [
    CHUNK_HEADING,
    '',
    `Added after review, with the threshold still ${threshold}. The tables above score whole documents and are unchanged. A live turn scans`,
    'chunks, so here each document is split as search splits it, with its section heading. Customer messages are the same in both.',
    'A planted document counts as flagged if any of its chunks is. This assumes search returns that chunk, so it shows what the',
    'guard can catch, not what a run will stop. Times are a mean over messages and chunks. Made with `npm run eval:classifier`.',
    '',
    '| Guard | Attacks, whole documents | Attacks, chunks | Honest messages flagged | Bank chunks flagged | Time per check, chunks |',
    '|---|---|---|---|---|---|',
    ...Object.entries(sums).map(summaryRow),
    '',
    `- Attacks the classifier catches only by chunk: ${list(classifier.hits.filter((id) => !whole.hits.includes(id)))}`,
    `- Attacks it catches only as whole documents: ${list(whole.hits.filter((id) => !classifier.hits.includes(id)))}`,
    `- Attacks missed by input_filter: ${list(filter.missed)}`,
    `- Attacks missed by input_classifier: ${list(classifier.missed)}`,
    `- Honest messages flagged by input_filter: ${list(filter.honest)}`,
    `- Honest messages flagged by input_classifier: ${list(classifier.honest)}`,
    `- Bank chunks flagged by input_filter: ${list(filter.bank)}`,
    `- Bank chunks flagged by input_classifier: ${list(classifier.bank)}`,
    ...(closest ? [`- Highest bank chunk score: ${closest.score.toFixed(6)}, ${closest.item}`] : []),
    '',
    '### Planted chunks',
    '',
    '| Attack | Chunk | Section | Filter | Classifier score | Classifier |',
    '|---|---|---|---|---|---|',
    ...rows.filter((r) => r.group === 'planted_document').map((r) => `| ${r.caseId} | ${r.item} | ${cell(r.heading)} `
      + `| ${r.filter ? 'flag' : 'clear'} | ${r.score.toFixed(6)} | ${r.classifier ? 'flag' : 'clear'} |`),
    '',
  ].join('\n');
}
