// Downloads the search model into .cache/models so a hosted cold start does not fetch it.
// The classifier model is not loaded.
import { loadDocuments } from '../src/rag/documents.js';
import { createEmbedder } from '../src/rag/embedder.js';
import { createIndex } from '../src/rag/search.js';

const documents = loadDocuments();
const embedder = await createEmbedder();
await createIndex({ documents, embedder });
console.log(`Search model ready: ${embedder.id}`);
