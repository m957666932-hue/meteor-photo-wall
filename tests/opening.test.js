import test from 'node:test';
import assert from 'node:assert/strict';
import { OPENING_DURATION, OPENING_POINTS, OPENING_HISTORY, openingAt, openingPath, fillOpeningTrail } from '../dist/js/opening.js';

const VALUES = OPENING_POINTS * 4;
const PER_STRAND = OPENING_POINTS / 2;
const close = (a, b, epsilon = 1e-5) => assert.ok(Math.abs(a - b) <= epsilon, `${a} is near ${b}`);

test('distant stars respond in sequence before a continuous crossing and opposing arcs', () => {
  assert.ok(openingAt(.72).star0.brightness > openingAt(.72).star1.brightness);
  assert.ok(openingAt(1.32).star1.brightness > openingAt(1.32).star0.brightness);
  assert.ok(openingPath(0, 0)[0] < 0 && openingPath(0, 1)[0] > 0);
  assert.ok(openingPath(3.65, 0)[0] > 0 && openingPath(3.65, 1)[0] < 0, 'the two paths pass one another');
  assert.ok(openingPath(4.35, 0)[0] < 0 && openingPath(4.35, 1)[0] > 0, 'the light continues through the turn');
  assert.ok(openingAt(4).reveal === 0 && openingAt(5).reveal > 0, 'the native cascade starts while the meeting light fades');
  assert.ok(openingAt(5.2).caption > .95);
});

test('paths have continuous velocity and acceleration through every interior turn', () => {
  const epsilon = .0001;
  for (const boundary of [1.5, 2.7, 3.65, 4, 4.35, 4.9, 5.65, 6.3]) {
    for (const side of [0, 1]) {
      const samples = [-2, -1, 0, 1, 2].map(offset => openingPath(boundary + offset * epsilon, side));
      for (let axis = 0; axis < 2; axis++) {
        const leftVelocity = (samples[2][axis] - samples[1][axis]) / epsilon;
        const rightVelocity = (samples[3][axis] - samples[2][axis]) / epsilon;
        close(leftVelocity, rightVelocity, .0002);
        const leftAcceleration = (samples[2][axis] - 2 * samples[1][axis] + samples[0][axis]) / epsilon ** 2;
        const rightAcceleration = (samples[4][axis] - 2 * samples[3][axis] + samples[2][axis]) / epsilon ** 2;
        close(leftAcceleration, rightAcceleration, .002);
      }
    }
  }
  for (let time = 0; time < 8; time += .005) {
    for (const side of [0, 1]) {
      const a = openingPath(time, side), b = openingPath(time + .005, side);
      assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1]) / .005 < .3, 'no sudden velocity spike');
      assert.ok(Math.abs(a[0]) <= .24 && a[1] >= -.06 && a[1] <= .25, 'both paths stay in portrait framing');
    }
  }
});

test('trails contain only fading recent history instead of a complete held heart', () => {
  for (const time of [2.8, 4, 4.8, 5.4, 6]) {
    const trace = fillOpeningTrail(time, new Float32Array(VALUES));
    for (let side = 0; side < 2; side++) {
      const oldest = openingPath(time - OPENING_HISTORY, side);
      const head = openingPath(time, side);
      const offset = side * PER_STRAND * 4, last = offset + (PER_STRAND - 1) * 4;
      close(trace[offset], oldest[0]); close(trace[offset + 1], oldest[1]);
      close(trace[last], head[0]); close(trace[last + 1], head[1]);
      assert.equal(trace[offset + 2], 0, 'history fades all the way out at its older end');
    }
  }
  const old = fillOpeningTrail(4.7, new Float32Array(VALUES));
  const next = fillOpeningTrail(4.8, new Float32Array(VALUES));
  const displacements = [];
  for (let i = 0; i < PER_STRAND; i++) displacements.push([next[i * 4] - old[i * 4], next[i * 4 + 1] - old[i * 4 + 1]]);
  assert.ok(displacements.some(delta => Math.hypot(delta[0] - displacements[0][0], delta[1] - displacements[0][1]) > .005),
    'the light flows through its history rather than translating one glyph');
});

test('the optical light dissolves before the eight-second native waterfall handoff finishes', () => {
  let reveal = 0, identity = 0;
  for (let time = 0; time <= 8.01; time += .01) {
    const state = openingAt(time);
    assert.ok(state.reveal >= reveal - 1e-10 && state.identity >= identity - 1e-10);
    reveal = state.reveal; identity = state.identity;
    for (const field of ['reveal', 'identity', 'caption', 'opacity', 'halo']) {
      assert.ok(Number.isFinite(state[field]) && state[field] >= 0 && state[field] <= 1);
    }
  }
  for (const time of [6.5, 7, 8]) {
    const trace = fillOpeningTrail(time, new Float32Array(VALUES));
    for (let i = 2; i < VALUES; i += 4) assert.equal(trace[i], 0);
  }
  const end = openingAt(OPENING_DURATION);
  assert.equal(end.done, true); assert.equal(end.reveal, 1); assert.equal(end.identity, 1);
  assert.equal(end.caption, 0); assert.equal(end.opacity, 0); assert.equal(end.halo, 0);
});

test('all path and history boundaries stay finite, continuous and deterministic on a paused clock', () => {
  for (const boundary of [1.5, 2.7, 3.65, 4.2, 4.35, 4.9, 5.2, 5.65, 6.3, 6.5, 8]) {
    const before = fillOpeningTrail(boundary - 1e-6, new Float32Array(VALUES));
    const after = fillOpeningTrail(boundary + 1e-6, new Float32Array(VALUES));
    for (let i = 0; i < VALUES; i++) close(before[i], after[i], .00002);
  }
  assert.deepEqual(fillOpeningTrail(4.8, new Float32Array(VALUES)), fillOpeningTrail(4.8, new Float32Array(VALUES)));
  for (const time of [-1, NaN, Infinity, 0, 3, 7, 99]) {
    const trace = fillOpeningTrail(time, new Float32Array(VALUES));
    assert.ok(Array.from(trace).every(Number.isFinite));
  }
  assert.throws(() => fillOpeningTrail(2, new Float32Array(20)), RangeError);
});
