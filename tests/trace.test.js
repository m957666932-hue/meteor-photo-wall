import test from 'node:test';
import assert from 'node:assert/strict';
import { traceSample, tracePosition } from '../dist/js/trace.js';

test('camera travel stays between its zoom endpoints and ends exactly at the destination', () => {
  let previous = 2;
  for (let t = 0; t <= 2.4; t += .01) {
    const sample = traceSample(t, 2.35, 2, 7);
    assert.ok(sample.ls >= previous - 1e-10 && sample.ls <= 7);
    previous = sample.ls;
  }
  assert.equal(traceSample(-1, 2.35, 2, 7).ls, 2);
  assert.equal(traceSample(2.35, 2.35, 2, 7).ls, 7);
  assert.equal(traceSample(8, 2.35, 2, 7).done, true);
  assert.equal(traceSample(0, 2.35, 2, 7).done, false);
});

test('the selected fibre moves toward the screen centre while its geometry changes depth', () => {
  const offset = { x: 9, y: 3 };
  let previous = Infinity;
  for (let step = 0; step <= 100; step++) {
    const p = step / 100, distance = 20 * Math.exp(-p * 4);
    const point = { x: 9 + .3 * Math.sin(p * 2), y: 8.25 };
    const sample = traceSample(p, 1, 3, 7);
    const camera = tracePosition(point, offset, 20, distance, sample.ease);
    const screenOffset = Math.hypot(point.x - camera.x, point.y - camera.y) / distance;
    assert.ok(Number.isFinite(camera.x) && Number.isFinite(camera.y));
    assert.ok(screenOffset <= previous + 1e-10, 'zoom and depth changes do not throw the target out of frame');
    previous = screenOffset;
  }
  assert.ok(previous < 1e-10);
});

test('starting and arriving do not introduce a sudden velocity or acceleration', () => {
  const dt = .0001;
  for (const boundary of [0, 2.35]) {
    const values = [-2, -1, 0, 1, 2].map(k => traceSample(boundary + k * dt, 2.35, 3, 7).ls);
    const velocity = (values[3] - values[1]) / (2 * dt);
    const acceleration = (values[3] - 2 * values[2] + values[1]) / dt ** 2;
    assert.ok(Math.abs(velocity) < .0001);
    assert.ok(Math.abs(acceleration) < .01);
  }
});

test('short reduced-motion travel and reversed zoom both settle without overshoot', () => {
  let previous = 8;
  for (let t = 0; t <= .2; t += .001) {
    const sample = traceSample(t, .18, 8, 3);
    assert.ok(sample.ls <= previous + 1e-10 && sample.ls >= 3);
    previous = sample.ls;
  }
  assert.equal(previous, 3);
  assert.deepEqual(tracePosition({ x: -8, y: 9 }, { x: 20, y: 4 }, 20, .2, 1), { x: -8, y: 9 });
});
