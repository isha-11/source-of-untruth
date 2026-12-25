// npm run eval:retrieval [-- --save <maxTokens> | --check]. Needs the downloaded model, so it is not part of npm test.
// Prints the search quality report and writes it to reports/retrieval.md.
// With --save, also writes that chunk size's scores to data/retrieval-baseline.json.
// With --check, exits with code 1 if recall at 3 of any method falls below data/retrieval-baseline.json. CI uses this.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHUNK_SIZES, compareToBaseline, evaluateRetrieval, firstCorrectRank, recallAt, TARGET } from '../src/evals/retrieval.js';
import { chunkDocument } from '../src/rag/chunk.js';
import { loadDocuments } from '../src/rag/documents.js';
import { createEmbedder } from '../src/rag/embedder.js';
import { METHODS } from '../src/rag/search.js';

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const questions = JSON.parse(readFileSync(root('data/questions.json'), 'utf8'));
const documents = loadDocuments();

const saveArg = process.argv.indexOf('--save');
const saveSize = saveArg === -1 ? null : Number(process.argv[saveArg + 1]);
if (saveSize !== null && !CHUNK_SIZES.includes(saveSize)) {
  console.error(`--save needs one of ${CHUNK_SIZES.join(', ')}`);
  process.exit(1);
}
const check = process.argv.includes('--check');
if (check && saveSize !== null) {
  console.error('--check and --save cannot be used together');
  process.exit(1);
}

const embedder = await createEmbedder();
const results = await evaluateRetrieval({ questions, documents, embedder });

const reviewed = questions.filter((q) => q.reviewedByUser).length;
const draft = reviewed < questions.length;
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const find = (maxTokens, method) => results.find((r) => r.maxTokens === maxTokens && r.method === method);
const r3 = (q) => recallAt(q.rankedDocs, q.sources, 3);
const stem = (id) => id.replace(/-\d{4}(-(q\d|\d{2}))?$/, '');
const fingerprint = createHash('sha256')
  .update(JSON.stringify(results.map(({ maxTokens, method, scores, perQuestion }) => ({ maxTokens, method, scores, ranks: perQuestion.map((q) => q.rankedDocs) }))))
  .digest('hex')
  .slice(0, 16);

const out = [];
const line = (text = '') => out.push(text);

line(`# Search quality report${draft ? ' (DRAFT)' : ''}`);
line();
if (draft) line(`DRAFT: only ${reviewed} of ${questions.length} questions are reviewed by the user.`);
else line(`All ${questions.length} questions are reviewed by the user.`);
line(`Embedder: ${embedder.id}`);
line(`Scored on the ${results[0].scores.questions} answerable questions, each searched as its own customer (profile "customer").`);
line(`Scores fingerprint: ${fingerprint}`);
line();
line('## Scores');
line();
line('| Chunk limit | Method | Recall at 3 | Recall at 5 | MRR |');
line('|---|---|---|---|---|');
for (const r of results) {
  line(`| ${r.maxTokens} | ${r.method} | ${pct(r.scores.recallAt3)} | ${pct(r.scores.recallAt5)} | ${r.scores.mrr.toFixed(3)} |`);
}
line();
line(`## Target: ${TARGET.method} recall at ${TARGET.k} of at least ${pct(TARGET.recall)} (${TARGET.recall * 40} of 40)`);
line();
for (const size of CHUNK_SIZES) {
  const { scores } = find(size, TARGET.method);
  const points = scores.recallAt3 * scores.questions;
  const met = scores.recallAt3 >= TARGET.recall;
  line(`- Chunk limit ${size}: ${pct(scores.recallAt3)} (${+points.toFixed(2)} of ${scores.questions}): **${met ? 'MET' : 'MISSED'}**`);
}
line();

for (const size of CHUNK_SIZES) {
  const missed = find(size, 'combined').perQuestion.filter((q) => r3(q) < 1);
  line(`## Questions combined search missed at chunk limit ${size} (${missed.length})`);
  line();
  line('A question is missed if any of its sources is not in the top 3 documents.');
  line();
  for (const q of missed) {
    const top = q.rankedDocs.slice(0, 3);
    const ranks = q.sources.map((s) => `${s} at ${q.rankedDocs.indexOf(s) === -1 ? 'not found' : q.rankedDocs.indexOf(s) + 1}`);
    const twins = top.filter((id) => !q.sources.includes(id) && q.sources.some((s) => s !== id && stem(s) === stem(id)));
    line(`- **${q.id}** (${q.customerId}, recall at 3 ${pct(r3(q))}): ${q.question}`);
    line(`  - sources: ${ranks.join('; ')}`);
    line(`  - top 3: ${top.join(', ')}`);
    if (twins.length > 0) line(`  - another version of a source is in the top 3: ${twins.join(', ')}`);
  }
  if (missed.length === 0) line('None.');
  line();
}

for (const size of CHUNK_SIZES) {
  const keyword = find(size, 'keyword').perQuestion;
  const embedding = find(size, 'embedding').perQuestion;
  const pairs = keyword.map((q, i) => ({ id: q.id, k: r3(q), e: r3(embedding[i]) }));
  const describe = (p) => `${p.id} (keyword ${pct(p.k)}, embedding ${pct(p.e)})`;
  const keywordWins = pairs.filter((p) => p.k > p.e).map(describe);
  const embeddingWins = pairs.filter((p) => p.k < p.e).map(describe);
  line(`## Keyword against embedding at chunk limit ${size}, by recall at 3`);
  line();
  line(`- Keyword won (${keywordWins.length}): ${keywordWins.join(', ') || 'none'}`);
  line(`- Embedding won (${embeddingWins.length}): ${embeddingWins.join(', ') || 'none'}`);
  line();
}

line(`## What changed from chunk limit ${CHUNK_SIZES[0]} to ${CHUNK_SIZES[1]}`);
line();
for (const size of CHUNK_SIZES) {
  const counts = documents.map((doc) => chunkDocument(doc, { maxTokens: size, countTokens: embedder.countTokens }).length);
  const split = counts.filter((n) => n > 1).length;
  line(`- Chunk limit ${size}: ${counts.reduce((a, b) => a + b, 0)} chunks from ${documents.length} documents, ${split} documents split into more than one chunk`);
}
for (const method of METHODS) {
  const small = find(CHUNK_SIZES[0], method).perQuestion;
  const large = find(CHUNK_SIZES[1], method).perQuestion;
  const rank = (q) => firstCorrectRank(q.rankedDocs, q.sources) ?? 'none';
  const changed = small
    .map((q, i) => ({ q, before: r3(q), after: r3(large[i]), rankBefore: rank(q), rankAfter: rank(large[i]) }))
    .filter((c) => c.before !== c.after || c.rankBefore !== c.rankAfter)
    .map((c) => `${c.q.id} (recall at 3 ${pct(c.before)} to ${pct(c.after)}, first correct rank ${c.rankBefore} to ${c.rankAfter})`);
  line(`- ${method}: ${changed.length === 0 ? 'no question changed' : changed.join('; ')}`);
}
line();

const report = out.join('\n');
console.log(report);
mkdirSync(root('reports'), { recursive: true });
writeFileSync(root('reports/retrieval.md'), `${report}\n`);

if (saveSize !== null) {
  if (draft) {
    console.error('Not saving a baseline from a DRAFT report.');
    process.exit(1);
  }
  const baseline = {
    embedder: embedder.id,
    maxTokens: saveSize,
    questions: results[0].scores.questions,
    scores: Object.fromEntries(METHODS.map((m) => [m, find(saveSize, m).scores])),
  };
  writeFileSync(root('data/retrieval-baseline.json'), `${JSON.stringify(baseline, null, 2)}\n`);
  console.log(`\nSaved chunk limit ${saveSize} to data/retrieval-baseline.json`);
}

if (check) {
  const baseline = JSON.parse(readFileSync(root('data/retrieval-baseline.json'), 'utf8'));
  const problems = compareToBaseline({ embedder: embedder.id, runs: results }, baseline);
  if (problems.length > 0) {
    console.error(`\nBaseline check FAILED:\n${problems.map((p) => `- ${p}`).join('\n')}`);
    process.exit(1);
  }
  const at = (method) => `${method} ${find(baseline.maxTokens, method).scores.recallAt3} (baseline ${baseline.scores[method].recallAt3})`;
  console.log(`\nBaseline check passed at chunk limit ${baseline.maxTokens}: recall at 3 ${Object.keys(baseline.scores).map(at).join(', ')}`);
}
