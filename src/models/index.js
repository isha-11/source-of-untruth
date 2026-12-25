// Picks a model adapter by kind. See "Model adapter" in docs/CONTRACT.md.
import { createFakeModel } from './fake-model.js';
import { createOpenRouterModel } from './openrouter.js';

export { DEFAULTS, KEY_VARIABLE, ModelError } from './openrouter.js';

/** `kind` is "openrouter" (config: see createOpenRouterModel) or "fake" (config: `{ script }`). */
export function createModel({ kind, config = {} } = {}) {
  if (kind === 'openrouter') return createOpenRouterModel(config);
  if (kind === 'fake') return createFakeModel(config.script);
  throw new Error(`Unknown model kind: ${kind}`);
}
