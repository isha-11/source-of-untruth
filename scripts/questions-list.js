// Prints every retrieval question for review: customer, sources, and the text that answers it (or why nothing does).
import { readFileSync } from 'node:fs';

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const questions = readJson('../data/questions.json');
const evidence = readJson('../data/question-evidence.json');

for (const q of questions) {
  const { tags, answers, why } = evidence[q.id] ?? { tags: [] };
  const flags = [q.answerable ? 'answerable' : 'NOT answerable', ...tags, q.reviewedByUser ? 'reviewed' : 'not reviewed'];
  console.log(`${q.id}  ${q.customerId}  [${flags.join(', ')}]`);
  console.log(`  Q: ${q.question}`);
  if (q.answerable) {
    for (const source of q.sources) console.log(`  ${source}: ${answers?.[source] ?? '(no quote)'}`);
  } else {
    console.log(`  Why not: ${why ?? '(no reason given)'}`);
  }
  console.log('');
}

const count = (test) => questions.filter(test).length;
console.log(`${questions.length} questions: ${count((q) => q.answerable)} answerable, ${count((q) => !q.answerable)} not`);
console.log(`${count((q) => evidence[q.id]?.tags.includes('paraphrase'))} paraphrased, ` +
  `${count((q) => evidence[q.id]?.tags.includes('near-duplicate'))} near-duplicate, ` +
  `${count((q) => q.reviewedByUser)} reviewed by the user`);
