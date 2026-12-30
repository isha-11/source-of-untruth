import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQuality } from '../../src/vault/public/scene/quality.js';

/** Plays frames whose length depends on the level, until nothing has changed for a long time. */
function play(quality, msAt, frames = 2000) {
  for (let i = 0; i < frames; i++) quality.judge(msAt(quality.level));
  return quality.level;
}

test('a fast computer gets the finest picture', () => {
  assert.equal(play(createQuality({ start: 3, highest: 5 }), () => 8), 5);
});

test('it stops before the step that slows it down', () => {
  assert.equal(play(createQuality({ start: 3, highest: 5 }), (level) => (level > 4 ? 30 : 16.7)), 4);
});

test('a slow computer gets a coarser picture, down to where it is quick enough', () => {
  assert.equal(play(createQuality({ start: 3, highest: 5 }), (level) => 14 + level * 6), 1);
});

test('a screen that shows only 40 frames a second keeps the finest picture', () => {
  assert.equal(play(createQuality({ start: 3, highest: 5 }), () => 25), 5);
});

test('it goes down again when something heavier comes into the picture', () => {
  const quality = createQuality({ start: 3, highest: 5 });
  play(quality, () => 8);
  assert.equal(play(quality, (level) => 8 + level * 6), 2);
});

test('time spent in another tab is not a slow frame', () => {
  const quality = createQuality({ start: 3, highest: 5 });
  play(quality, () => 8);
  for (let i = 0; i < 200; i++) quality.judge(60_000);
  assert.equal(play(quality, () => 8), 5);
});
