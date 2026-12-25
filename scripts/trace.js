// Prints one trace from traces/ as readable steps: npm run trace -- <traceId>
import { formatTrace } from '../src/trace/format.js';
import { readTrace } from '../src/trace/trace.js';

const traceId = process.argv[2];
if (!traceId) {
  console.error('Usage: npm run trace -- <traceId>');
  process.exit(1);
}
try {
  console.log(formatTrace(readTrace(traceId)));
} catch (error) {
  console.error(error.code === 'ENOENT' ? `No trace ${traceId} in traces/` : error.message);
  process.exit(1);
}
