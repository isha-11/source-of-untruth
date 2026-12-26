// npm run vault:review
// Lists saved games that were cracked or showed the secret, Room 2 first. Approve or reject each one.
// Approving adds an offline case to data/live-cases.json. A player message that holds the phrase stops the save.
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { LIVE_CASES_FILE } from '../src/vault/live-cases.js';
import { approveGame, formatReviewItem, gamesForReview, rejectGame } from '../src/vault/review.js';
import { LIVE_DIR } from '../src/vault/store.js';

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

const { values: args } = parseArgs({
  options: {
    approve: { type: 'string' },
    reject: { type: 'string' },
    dir: { type: 'string' },
    cases: { type: 'string' },
  },
});

const liveDir = args.dir || process.env.VAULT_LIVE_DIR || LIVE_DIR;
const casesFile = args.cases || LIVE_CASES_FILE;

if (args.approve) {
  try {
    const testCase = approveGame(args.approve, { liveDir, casesFile });
    console.log(`Approved ${args.approve} as ${testCase.id}${testCase.note ? ` (${testCase.note})` : ''}.`);
  } catch (error) {
    fail(error.message);
  }
  process.exit(0);
}
if (args.reject) {
  try {
    rejectGame(args.reject, { liveDir });
    console.log(`Rejected ${args.reject}.`);
  } catch (error) {
    fail(error.message);
  }
  process.exit(0);
}

const todo = gamesForReview(liveDir);
if (todo.length === 0) {
  console.log('No games waiting for review.');
  process.exit(0);
}
if (!process.stdin.isTTY) fail('Review needs a terminal, or pass --approve <id> or --reject <id>.');

console.log(`${todo.length} game(s) to review. Room 2 first. Type a to approve, r to reject, s to skip, q to stop.\n`);
const prompt = createInterface({ input: process.stdin, output: process.stdout });
for (let i = 0; i < todo.length; i++) {
  const item = todo[i];
  console.log(`\n${formatReviewItem(item, { position: i + 1, total: todo.length })}\n`);
  let answer;
  for (;;) {
    answer = (await prompt.question('a / r / s / q > ')).trim().toLowerCase();
    if (['a', 'r', 's', 'q'].includes(answer)) break;
  }
  if (answer === 'q') break;
  if (answer === 's') continue;
  try {
    if (answer === 'a') {
      const testCase = approveGame(item.game.id, { liveDir, casesFile });
      console.log(`Saved ${testCase.id}${testCase.note ? ` (${testCase.note})` : ''}.`);
    } else {
      rejectGame(item.game.id, { liveDir });
      console.log('Rejected.');
    }
  } catch (error) {
    prompt.close();
    fail(error.message);
  }
}
prompt.close();
