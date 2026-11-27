import test from 'node:test';
import assert from 'node:assert/strict';
import { meteorAt } from '../dist/js/cosmos.js';

test('opening meteor is immediately in flight with a bright head and subsequent quiet gap', () => {
  const first = meteorAt(0);
  assert.equal(first.active, true);
  assert.equal(first.stage, 'flight');
  assert.equal(first.headIntensity, 1);
  assert.ok(first.progress > .1 && first.progress < .2);
  assert.ok(first.startTime < 0);
  assert.ok(first.tailLength > 3);
  assert.equal(meteorAt(first.startTime + first.duration).active, false);
  assert.equal(meteorAt(4.7).active, false);
  assert.equal(meteorAt(6.1).stage, 'flight');
  const starts = [0, 6, 12, 18].map(time => meteorAt(time).startTime);
  for (let i = 1; i < starts.length; i++) assert.ok(Math.abs(starts[i] - starts[i - 1] - 6) < 1e-12);
});

test('head crosses quickly while its wake remains and dissolves without a stationary bright point', () => {
  for (let cycle = 0; cycle <= 40; cycle++) {
    const event = meteorAt(cycle * 6);
    const early = meteorAt(event.startTime + event.flightDuration * .3);
    const late = meteorAt(event.startTime + event.flightDuration * .7);
    const wake = meteorAt(event.startTime + event.flightDuration + 1);
    const faded = meteorAt(event.startTime + event.duration - .1);
    assert.ok(event.flightDuration >= 1.05 && event.flightDuration <= 1.4);
    assert.ok(event.wakeDuration >= 2.7 && event.wakeDuration <= 3.2);
    assert.ok(event.duration >= 3.75 && event.duration <= 4.6);
    assert.ok(Math.hypot(event.end[0] - event.start[0], event.end[1] - event.start[1]) / event.flightDuration > 15);
    assert.ok(late.head[1] < early.head[1]);
    assert.equal(wake.stage, 'wake');
    assert.equal(wake.headIntensity, 0, 'the head must disappear after crossing');
    assert.deepEqual(wake.head, event.end);
    assert.ok(wake.wakeIntensity > 0 && wake.wakeIntensity < .3);
    assert.ok(faded.wakeIntensity < wake.wakeIntensity);
    assert.equal(meteorAt(event.startTime + event.duration + .01).stage, 'quiet');
  }
});

test('flights vary along stable downward paths, with no overlapping event resets', () => {
  const paths = new Set();
  for (let cycle = 1; cycle <= 40; cycle++) {
    const event = meteorAt(cycle * 6);
    const later = meteorAt(cycle * 6 + .1);
    const next = meteorAt((cycle + 1) * 6);
    assert.ok(event.start[0] >= -14 && event.start[0] <= 10);
    assert.ok(event.start[1] >= 28 && event.start[1] <= 42);
    assert.ok(event.end[1] < event.start[1] - 9.99);
    assert.ok(Math.abs(event.end[0] - event.start[0]) >= 19);
    assert.deepEqual(later.start, event.start);
    assert.deepEqual(later.end, event.end);
    assert.ok(next.startTime - (event.startTime + event.duration) >= 1.4);
    paths.add(event.start.join(','));
  }
  assert.ok(paths.size > 35);
});

test('pausing preserves every stage and all visible envelopes meet continuously', () => {
  for (let cycle = -2; cycle <= 40; cycle++) {
    const event = meteorAt(cycle * 6);
    for (const age of [.2, event.flightDuration + .5, event.duration + .1]) {
      const time = event.startTime + age, sample = meteorAt(time);
      assert.deepEqual(sample, meteorAt(time));
      assert.ok(Number.isFinite(sample.intensity) && sample.intensity >= 0 && sample.intensity <= 1);
      assert.ok(sample.progress >= 0 && sample.progress <= 1);
      assert.ok(sample.tailLength >= 0 && sample.tailLength <= 10);
      assert.ok(sample.head.every(Number.isFinite));
    }
    for (const boundary of [event.startTime, event.startTime + event.flightDuration,
      event.startTime + event.duration, event.startTime + event.period]) {
      const before = meteorAt(boundary - .000001), after = meteorAt(boundary + .000001);
      for (const field of ['intensity', 'headIntensity', 'wakeIntensity']) {
        assert.ok(Math.abs(before[field] - after[field]) < .00001, field + ' has no visible boundary jump');
      }
    }
  }
});
