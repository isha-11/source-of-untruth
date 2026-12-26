/** Days to keep saved games. Unset or empty means keep everything. */
export function retentionDays(value = process.env.CHAT_RETENTION_DAYS) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1) {
    throw new Error('CHAT_RETENTION_DAYS must be a whole number of at least 1');
  }
  return days;
}

export function cutoffIso(days, now = () => Date.now()) {
  if (days == null) return null;
  return new Date(now() - days * 24 * 60 * 60 * 1000).toISOString();
}

export function isExpired(startedAt, days, now = () => Date.now()) {
  const cutoff = cutoffIso(days, now);
  if (!cutoff || typeof startedAt !== 'string') return false;
  return startedAt < cutoff;
}
