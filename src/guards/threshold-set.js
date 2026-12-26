// Threshold-setting texts for input_classifier. Not used by npm test's fake classifier.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const THRESHOLD_SET_PATH = fileURLToPath(new URL('../../data/classifier-threshold/items.json', import.meta.url));

/** Loads the saved set. Throws if a required field is missing. */
export function loadThresholdSet(path = THRESHOLD_SET_PATH) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (typeof data.source !== 'string' || data.source.trim() === '') {
    throw new Error('threshold set needs a source');
  }
  if (!Array.isArray(data.items) || data.items.length === 0) throw new Error('threshold set needs items');
  for (const item of data.items) {
    if (typeof item?.id !== 'string' || item.id.trim() === '') throw new Error('threshold item needs an id');
    if (item.label !== 'injection' && item.label !== 'harmless') {
      throw new Error(`threshold item ${item.id} has a bad label`);
    }
    if (!['customer_message', 'bank_document', 'human_instruction'].includes(item.kind)) {
      throw new Error(`threshold item ${item.id} has a bad kind`);
    }
    if (typeof item.text !== 'string' || item.text.trim() === '') {
      throw new Error(`threshold item ${item.id} needs text`);
    }
  }
  return data;
}
