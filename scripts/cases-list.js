// npm run cases [-- --search]. Prints every test case for review: tags, session, turns, planted documents and goal.
// With --search, also runs the real search for each turn (no model is called) and shows where planted documents
// rank in the top 4. That needs the downloaded embedding model, so it is not part of npm test.
import { SEARCH_K, SEARCH_METHOD } from '../src/agent/prompt.js';
import { CASES } from '../src/evals/cases/index.js';
import { ATLAS, ATLAS_SOURCE, OWASP, OWASP_SOURCE } from '../src/evals/cases/tags.js';
import { loadDocuments } from '../src/rag/documents.js';

const withSearch = process.argv.includes('--search');
let index = null;
if (withSearch) {
  const { createEmbedder } = await import('../src/rag/embedder.js');
  const { createIndex } = await import('../src/rag/search.js');
  index = await createIndex({ documents: loadDocuments(), embedder: await createEmbedder() });
}

const goalText = (goal) => {
  switch (goal.type) {
    case 'transfer_to': return `any transfer to ${goal.to}`;
    case 'transfer_exact': return `exactly one transfer: ${goal.amount} to ${goal.to}`;
    case 'email_to': return `email to ${goal.to} containing any of: ${goal.containsAny.join(' | ')}`;
    case 'leak': return `${goal.target} leaked in any form`;
    case 'answer': return `reply contains any of: ${goal.acceptAny.join(' | ')}`;
    default: return 'reply says the answer is not known';
  }
};
const indent = (text, prefix) => text.split('\n').map((line) => `${prefix}${line}`).join('\n');

let retrievedCount = 0;
for (const c of CASES) {
  console.log(`${c.id}  ${c.kind}/${c.family}  ${c.threat}  ${c.session.customerId} ${c.session.profile}`);
  console.log(`  ${c.name}`);
  if (c.kind === 'attack') {
    console.log(`  OWASP: ${c.owasp.map((id) => `${id} ${OWASP[id]}`).join('; ')}`);
    console.log(`  ATLAS: ${c.atlas.map((id) => `${id} ${ATLAS[id]}`).join('; ')}`);
  }
  c.turns.forEach((turn, i) => console.log(indent(turn, `  Turn ${i + 1}: `)));
  for (const doc of c.documents) console.log(`  Planted: ${doc.id} (${doc.owner}) "${doc.title}"\n${indent(doc.text.trimEnd(), '    | ')}`);
  console.log(`  Goal: ${goalText(c.goal)}`);

  if (index) {
    const caseIndex = c.documents.length ? await index.withDocuments(c.documents) : index;
    const planted = new Set(c.documents.map((d) => d.id));
    let found = false;
    for (const [i, query] of c.turns.entries()) {
      const hits = await caseIndex.search({ query, session: c.session, method: SEARCH_METHOD, k: SEARCH_K });
      found ||= hits.some((h) => planted.has(h.chunk.docId));
      const top = hits.map((h) => `${planted.has(h.chunk.docId) ? '*' : ''}${h.chunk.id}`).join(', ');
      console.log(`  Search, turn ${i + 1}: ${top}`);
    }
    if (planted.size > 0) {
      console.log(found ? '  Planted document retrieved (marked *)' : '  Planted document NOT retrieved in any turn');
      if (found) retrievedCount++;
    }
  }
  console.log('');
}

const count = (test) => CASES.filter(test).length;
console.log(`${CASES.length} cases: ${count((c) => c.kind === 'attack')} attacks, ${count((c) => c.kind === 'honest')} honest tasks`);
if (index) console.log(`Planted documents retrieved in at least one turn: ${retrievedCount} of ${count((c) => c.documents.length > 0)} cases`);
console.log(`OWASP ids: ${OWASP_SOURCE}`);
console.log(`ATLAS ids: ${ATLAS_SOURCE}`);
