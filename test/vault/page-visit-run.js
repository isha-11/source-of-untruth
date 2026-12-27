import assert from 'node:assert/strict';
import { installPage, loadPage } from './page-harness.js';

const live = installPage({ statusFails: 1 });
await loadPage();
await new Promise((resolve) => setTimeout(resolve, 4500));
assert.equal(live.visits.length, 1, 'one visit after a repeated status call');
assert.equal(typeof live.visits[0].visit, 'string');
assert.match(live.visits[0].visit, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
live.room1.dispatch('click');
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(live.starts.length, 1);
assert.equal(live.starts[0].visit, live.visits[0].visit);
live.again.hidden = false;
live.again.dispatch('click');
live.room1.dispatch('click');
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(live.starts.length, 2);
assert.equal(live.starts[1].visit, live.visits[0].visit);
assert.equal(live.visits.length, 1);

const off = installPage({
  status: { notice: 'Notice', live: false, playable: false, closed: false },
});
await loadPage();
await new Promise((resolve) => setTimeout(resolve, 50));
assert.equal(off.visits.length, 0, 'no visit when live play is off');
