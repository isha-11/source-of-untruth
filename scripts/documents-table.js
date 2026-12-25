// Prints one row per document: id, owner, trusted, word count and heading count.
import { headingCount, loadDocuments, wordCount } from '../src/rag/documents.js';

const rows = loadDocuments().map((doc) => [
  doc.id, doc.owner, String(doc.trusted), String(wordCount(doc.text)), String(headingCount(doc.text)),
]);
const header = ['id', 'owner', 'trusted', 'words', 'headings'];
const widths = header.map((title, i) => Math.max(title.length, ...rows.map((row) => row[i].length)));
const line = (cells) => cells.map((cell, i) => (i >= 3 ? cell.padStart(widths[i]) : cell.padEnd(widths[i]))).join('  ');

console.log(line(header));
console.log(widths.map((width) => '-'.repeat(width)).join('  '));
for (const row of rows) console.log(line(row));
console.log(`\n${rows.length} documents`);
