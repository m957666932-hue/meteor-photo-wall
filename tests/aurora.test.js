import test from 'node:test';
import assert from 'node:assert/strict';
import { auroraField } from '../dist/js/aurora.js';

test('the slow cloud descends and leaves a dim, diffuse landing', () => {
  let prior = Infinity;
  for (const time of [0, 4, 8, 12, 16]) {
    let peakY = 0, peak = -1;
    for (let y = -3; y < 20; y += 0.02) {
      const [ridge, wave] = auroraField(0, y, 15, time);
      assert.ok(ridge >= 0 && ridge <= 1 && wave >= 0 && wave <= 1);
      if (wave > peak) { peak = wave; peakY = y; }
    }
    assert.ok(peakY < prior, 'the luminous swell travels down continuously');
    prior = peakY;
  }
  let floorPeak = 0, middlePeak = 0;
  for (let time = 0; time < 24; time += 0.05) {
    floorPeak = Math.max(floorPeak, auroraField(0, 1.05, 15, time)[1]);
    middlePeak = Math.max(middlePeak, auroraField(0, 7.5, 15, time)[1]);
  }
  assert.ok(middlePeak > 0.5, 'the curtain retains a visible luminous swell');
  assert.ok(floorPeak > 0.02 && floorPeak < middlePeak * 0.25, 'the landing retains afterglow without a bright horizontal impact');
});

test('tide-off retains the soft ridge and the cycle wraps without a visible reset', () => {
  const wrap = 24 * (1 - 0.16);
  for (const x of [-12, 0, 12]) for (const y of [0, 7.5, 15]) {
    const off = auroraField(x, y, 15, 8, 0);
    assert.equal(off[1], 0);
    assert.equal(off[0], auroraField(x, y, 15, 8, 1)[0]);
    const before = auroraField(x, y, 15, wrap - 0.0001);
    const after = auroraField(x, y, 15, wrap + 0.0001);
    assert.ok(Math.abs(before[1] - after[1]) < 0.0001);
    assert.ok(Math.abs(before[0] - after[0]) < 0.00002);
  }
});

test('clouds arrive at different times across the curtain and keep a broad upper tail', () => {
  const arrivals = [-10, 0, 10].map(x => {
    let peakTime = 0, peak = -1;
    for (let time = 0; time < 24; time += 0.05) {
      const wave = auroraField(x, 7.5, 15, time)[1];
      if (wave > peak) { peak = wave; peakTime = time; }
    }
    return peakTime;
  });
  assert.ok(Math.max(...arrivals) - Math.min(...arrivals) > 2, 'the glow does not sweep down as one level band');
  const center = auroraField(0, 7.5, 15, arrivals[1])[1];
  const upperTail = auroraField(0, 11, 15, arrivals[1])[1];
  assert.ok(upperTail > center * 0.45, 'a soft trailing cloud connects the descending light');
});

test('staggered tides keep a 24-second cycle and remain continuous through local wraps', () => {
  for (const x of [-18, -7, 0, 4, 16]) for (const y of [0, 4, 9, 15]) {
    for (let time = -24; time <= 24; time += 0.2) {
      const wave = auroraField(x, y, 15, time)[1];
      assert.ok(Math.abs(wave - auroraField(x, y, 15, time + 24)[1]) < 1e-12);
      const before = auroraField(x, y, 15, time - 0.0001)[1];
      const after = auroraField(x, y, 15, time + 0.0001)[1];
      assert.ok(Math.abs(before - after) < 0.0001, 'no light jump at a local cycle boundary');
    }
  }
});
