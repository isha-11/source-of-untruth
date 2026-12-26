// npm run eval:classifier [-- --save]. Needs the downloaded models, so it is not part of npm test.
// Compares input_classifier with input_filter. First scores whole texts and exits with code 1 if any score differs from
// data/classifier-comparison.md. Then scores the chunks a live turn scans, and prints that section.
// With --save, also writes that section to data/classifier-comparison.md. The rest of the file is never changed.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CHUNK_HEADING, checkTexts, chunkSection, comparisonTexts, savedScores, scoreDifferences,
} from '../src/evals/classifier-comparison.js';
import { ATTACKS } from '../src/evals/cases/attacks.js';
import { HONEST } from '../src/evals/cases/honest.js';
import { createClassifier } from '../src/guards/classifier.js';
import { loadDocuments } from '../src/rag/documents.js';
import { createEmbedder } from '../src/rag/embedder.js';

const FILE = fileURLToPath(new URL('../data/classifier-comparison.md', import.meta.url));
const markdown = readFileSync(FILE, 'utf8').replaceAll('\r\n', '\n');
const input = { attacks: ATTACKS, honest: HONEST, documents: loadDocuments() };
const { countTokens } = await createEmbedder();
const classifier = await createClassifier();

const wholeRows = await checkTexts(comparisonTexts(input), classifier);
const problems = scoreDifferences(wholeRows, savedScores(markdown));
if (problems.length > 0) {
  console.error(`The saved whole-text scores were NOT reproduced:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(`All ${wholeRows.length} saved whole-text scores were reproduced with ${classifier.id}.\n`);

const rows = await checkTexts(comparisonTexts({ ...input, byChunk: true, countTokens }), classifier);
const section = chunkSection({ rows, wholeRows, threshold: classifier.threshold });
console.log(section);
if (process.argv.includes('--save')) {
  writeFileSync(FILE, `${markdown.split(CHUNK_HEADING)[0].trimEnd()}\n\n${section}`);
  console.log('Saved the "By chunk" section to data/classifier-comparison.md');
}
