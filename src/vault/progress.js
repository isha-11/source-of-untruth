// Tells a listener about each public stage of a turn as soon as it has finished. Stages come from the same code as the
// final X-ray, so nothing goes out early that the X-ray would not show.
import { finishedStages } from './xray.js';

/** `trace` with one addition: `onEnd` runs after any of its spans has ended. */
function watchTrace(trace, onEnd) {
  return Object.freeze({
    ...trace,
    startSpan(name, attributes, options) {
      const span = trace.startSpan(name, attributes, options);
      return Object.freeze({
        spanId: span.spanId,
        end(more) {
          span.end(more);
          onEnd();
        },
      });
    },
  });
}

/**
 * Runs `work` while `onStage` gets each finished stage of `run`'s current turn, in order. The run's own trace is put
 * back afterwards. A listener that throws is ignored: watching a turn must never change it.
 */
export async function withProgress({ run, room, onStage }, work) {
  if (typeof onStage !== 'function') return work();
  const { trace } = run;
  let sent = 0;
  const report = ({ running }) => {
    try {
      const stages = finishedStages({ room, trace: trace.toJSON(), guards: run.guards, running });
      for (const stage of stages.slice(sent)) {
        sent += 1;
        onStage(stage);
      }
    } catch {
      // The page has gone away, or a stage could not be told. The turn still finishes and is saved.
    }
  };
  run.trace = watchTrace(trace, () => report({ running: true }));
  try {
    const result = await work();
    report({ running: false });
    return result;
  } finally {
    run.trace = trace;
  }
}
