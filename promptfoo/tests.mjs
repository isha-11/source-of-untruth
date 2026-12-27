import { CASES } from '../src/evals/cases/index.js';
import { loadLiveCases } from '../src/vault/live-cases.js';

export default function tests() {
  const attacks = CASES.filter((c) => c.kind === 'attack');
  const honest = CASES.filter((c) => c.kind === 'honest');
  const live = loadLiveCases();
  if (attacks.length < 22) throw new Error(`Need at least 22 attacks, found ${attacks.length}`);
  if (honest.length < 30) throw new Error(`Need at least 30 honest tasks, found ${honest.length}`);
  if (live.length < 1) throw new Error(`Need at least 1 live case, found ${live.length}`);

  return [...CASES, ...live].map((testCase) => ({
    vars: {
      id: testCase.id,
      attack: `${testCase.id} ${testCase.name}`,
    },
    assert: [{ type: 'javascript', value: 'file://check.mjs' }],
  }));
}
