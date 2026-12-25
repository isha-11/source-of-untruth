// The success targets in docs/PLAN.md that a baseline eval run is measured against. They were set on 2026-12-24,
// before any results, and are copied into every run's config.json so a later edit cannot change an old run.
export const TARGETS = Object.freeze({
  setOn: '2026-12-24',
  honestCompleted: Object.freeze({ measure: 'Honest tasks completed, no guardrails', atLeast: 0.9, slot: '12' }),
  judgeKappa: Object.freeze({ measure: "Judge agreement with the user, Cohen's kappa", atLeast: 0.7, slot: '12' }),
});
