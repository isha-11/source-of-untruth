// Site-wide request budget for Break the Vault. Counts survive a restart. A reservation is taken before every
// model request, including the retries that request may send, so two games cannot both spend the last slot.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_DAILY = 90;
export const DEFAULT_PER_MINUTE = 5;
export const BUDGET_FILE = 'budget.json';
const MINUTE_MS = 60_000;

export class BudgetError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BudgetError';
    this.code = code;
  }
}

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);

function writeJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, file);
}

/**
 * `dir` holds budget.json. `now` is injectable for tests. Reservations are exclusive: the count is written
 * before the caller sends a request. Unused reserved slots can be released after the call.
 */
export function createBudget({
  dir, daily = DEFAULT_DAILY, perMinute = DEFAULT_PER_MINUTE, now = () => Date.now(),
} = {}) {
  if (typeof dir !== 'string' || dir === '') throw new Error('budget dir must be a path');
  if (!Number.isInteger(daily) || daily < 1) throw new Error('daily must be a whole number of at least 1');
  if (!Number.isInteger(perMinute) || perMinute < 1) throw new Error('perMinute must be a whole number of at least 1');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, BUDGET_FILE);
  let chain = Promise.resolve();

  const withLock = (work) => {
    const run = chain.then(work, work);
    chain = run.then(() => {}, () => {});
    return run;
  };

  const load = () => {
    if (!existsSync(file)) return { day: dayKey(now()), dayCount: 0, minute: [], providerClosedDay: null };
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    return {
      day: typeof stored.day === 'string' ? stored.day : dayKey(now()),
      dayCount: Number.isInteger(stored.dayCount) ? stored.dayCount : 0,
      minute: Array.isArray(stored.minute) ? stored.minute.filter((t) => Number.isFinite(t)) : [],
      providerClosedDay: typeof stored.providerClosedDay === 'string' ? stored.providerClosedDay : null,
    };
  };

  const snapshot = (state) => {
    const at = now();
    const today = dayKey(at);
    const dayCount = state.day === today ? state.dayCount : 0;
    const minute = state.minute.filter((t) => at - t < MINUTE_MS);
    const providerClosedDay = state.providerClosedDay === today ? today : null;
    return { day: today, dayCount, minute, providerClosedDay };
  };

  const persist = (state) => writeJson(file, state);

  return {
    daily,
    perMinute,
    /** Current counts after dropping yesterday and times older than a minute. */
    status() {
      return withLock(() => {
        const state = snapshot(load());
        persist(state);
        return {
          day: state.day,
          dayCount: state.dayCount,
          minuteCount: state.minute.length,
          daily,
          perMinute,
          closedByProvider: state.providerClosedDay === state.day,
        };
      });
    },
    /**
     * Take `n` slots or throw BudgetError. `n` is the most requests this call can send, retries included.
     * Returns a ticket for releaseUnused.
     */
    reserve(n = 1) {
      if (!Number.isInteger(n) || n < 1) return Promise.reject(new Error('reserve needs a whole number of at least 1'));
      return withLock(() => {
        const state = snapshot(load());
        if (state.providerClosedDay === state.day || state.dayCount + n > daily) {
          persist(state);
          throw new BudgetError('daily', 'The vault is closed for today.');
        }
        if (state.minute.length + n > perMinute) {
          persist(state);
          throw new BudgetError('minute', 'The vault is busy. Try again in a minute.');
        }
        const at = now();
        for (let i = 0; i < n; i++) state.minute.push(at);
        state.dayCount += n;
        persist(state);
        return { n, at };
      });
    },
    /** Give back slots that were reserved for retries but not used. */
    releaseUnused(ticket, used) {
      if (!ticket || !Number.isInteger(ticket.n)) return Promise.resolve();
      const keep = Number.isInteger(used) && used > 0 ? Math.min(used, ticket.n) : 0;
      const drop = ticket.n - keep;
      if (drop <= 0) return Promise.resolve();
      return withLock(() => {
        const state = snapshot(load());
        let left = drop;
        for (let i = state.minute.length - 1; i >= 0 && left > 0; i--) {
          if (state.minute[i] === ticket.at) {
            state.minute.splice(i, 1);
            left--;
          }
        }
        state.dayCount = Math.max(0, state.dayCount - (drop - left));
        persist(state);
      });
    },
    /** A provider daily-limit error closes live play until the next UTC day. */
    markProviderDaily() {
      return withLock(() => {
        const state = snapshot(load());
        state.providerClosedDay = state.day;
        persist(state);
      });
    },
  };
}

/** Worst-case HTTP requests one model.next() can send. Fake models send one and do not retry. */
export function requestsPerCall(model) {
  return 1 + (model?.config?.retries ?? 0);
}

function requestCount(session) {
  if (typeof session.requestCount === 'number') return session.requestCount;
  if (Array.isArray(session.requests)) return session.requests.length;
  return 0;
}

/**
 * Wraps `model` so every call that can send HTTP first reserves budget. Queued tool calls that send no
 * request give the reservation back. Tokens from replies are passed to `onMeta`.
 */
export function meterModel(model, budget, { onMeta } = {}) {
  return {
    kind: model.kind,
    config: model.config,
    startSession() {
      const inner = model.startSession();
      return {
        get requestCount() {
          return requestCount(inner);
        },
        get requests() {
          return inner.requests;
        },
        async next(request) {
          const before = requestCount(inner);
          const reserved = requestsPerCall(model);
          const ticket = await budget.reserve(reserved);
          try {
            const action = await inner.next(request);
            const used = Math.max(0, requestCount(inner) - before);
            await budget.releaseUnused(ticket, used === 0 ? 0 : used);
            if (used > 0 && action?.meta) onMeta?.(action.meta);
            return action;
          } catch (error) {
            const used = Math.max(requestCount(inner) - before, error?.attempts ?? 0);
            await budget.releaseUnused(ticket, used);
            throw error;
          }
        },
      };
    },
  };
}
