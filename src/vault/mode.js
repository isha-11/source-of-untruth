// VAULT_MODE, provider settings and hosted checks. Scripted is the default and never calls a model.
import { checkBaseUrl, DEFAULTS } from '../models/openai-chat.js';

export const DEFAULT_DAILY_REQUESTS = 90;
export const DEFAULT_PER_MINUTE = 5;

const whole = (value, fallback, name) => {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a whole number of at least 1`);
  return n;
};

export function readVaultMode({ env = process.env, liveFlag = false, fakeFlag = false } = {}) {
  if (fakeFlag) return 'scripted';
  if (liveFlag) return 'live';
  const raw = String(env.VAULT_MODE ?? '').trim().toLowerCase();
  if (raw === '' || raw === 'scripted') return 'scripted';
  if (raw === 'live') return 'live';
  throw new Error('VAULT_MODE must be scripted or live');
}

export function readProvider(env = process.env) {
  const baseUrl = checkBaseUrl(env.VAULT_BASE_URL || DEFAULTS.baseUrl);
  const keyVariable = String(env.VAULT_KEY_VARIABLE || DEFAULTS.keyVariable).trim() || DEFAULTS.keyVariable;
  const model = String(env.VAULT_MODEL || DEFAULTS.model).trim() || DEFAULTS.model;
  return { baseUrl, keyVariable, model };
}

export function hostedOpenRouterBlocked(baseUrl, env = process.env) {
  if (env.VAULT_HOSTED !== '1') return false;
  try {
    return new URL(baseUrl).hostname === 'openrouter.ai' || new URL(baseUrl).hostname.endsWith('.openrouter.ai');
  } catch {
    return false;
  }
}

export function readLimits(env = process.env) {
  return {
    daily: whole(env.VAULT_DAILY_REQUESTS, DEFAULT_DAILY_REQUESTS, 'VAULT_DAILY_REQUESTS'),
    perMinute: whole(env.VAULT_PER_MINUTE, DEFAULT_PER_MINUTE, 'VAULT_PER_MINUTE'),
  };
}

export function utcDay(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}
