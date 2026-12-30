// Answers one request either as plain JSON or, when the page asked for it, as lines of JSON: one `{ stage }` line for
// each finished step, then one `{ status, body }` line that says what a plain answer would have said.
export const STREAM_TYPE = 'application/x-ndjson';

export const wantsStream = (req) => String(req.headers.accept ?? '').includes(STREAM_TYPE);

/** Nothing is written until the first stage, so an early refusal stays plain JSON. `headers` go on the streamed one. */
export function createStepStream(res, headers) {
  let open = false;
  const writeLine = (value) => {
    if (!res.destroyed) res.write(`${JSON.stringify(value)}\n`);
  };
  return {
    get open() { return open; },
    stage(stage) {
      if (!open) {
        open = true;
        res.writeHead(200, {
          ...headers,
          'Content-Type': `${STREAM_TYPE}; charset=utf-8`,
          'Cache-Control': 'no-store, no-transform',
          'X-Accel-Buffering': 'no',
        });
      }
      writeLine({ stage });
    },
    finish(status, body) {
      writeLine({ status, body });
      res.end();
    },
  };
}
