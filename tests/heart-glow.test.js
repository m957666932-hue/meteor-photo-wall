import test from 'node:test';
import assert from 'node:assert/strict';
import {
  heartDistance, safeHeartSize, heartStage, photoStage, heartFall,
} from '../dist/js/heart-glow.js';

test('the rounded heart has two lobes, an upper cleft, and a lower point', () => {
  assert.equal(heartDistance(0, 0), 0);
  assert.ok(Math.abs(heartDistance(0, 1)) < 1e-12);
  assert.ok(heartDistance(0, 0.5) < -0.3);
  assert.ok(heartDistance(-0.25, 1) < 0);
  assert.ok(heartDistance(0.25, 1) < 0);
  assert.ok(heartDistance(0, 1.05) > 0, 'the cleft is open between the lobes');
  assert.ok(heartDistance(0, -0.01) > 0, 'the pointed bottom ends at zero');
  assert.ok(heartDistance(0.5, 0.3) > 0, 'the lower sides narrow toward the tip');
  const radius = Math.SQRT2 / 4;
  assert.ok(Math.abs(heartDistance(0.25 + radius, 0.75)) < 1e-12);
  assert.ok(Math.abs(heartDistance(0.25, 0.75 + radius)) < 1e-12);
});

test('heart distance is finite, symmetric, and continuous across the lobe join', () => {
  for (let i = -16; i <= 16; i++) {
    for (let j = -4; j <= 28; j++) {
      const x = i / 20, y = j / 20;
      const distance = heartDistance(x, y);
      assert.ok(Number.isFinite(distance));
      assert.equal(distance, heartDistance(-x, y));
      assert.ok(Math.abs(heartDistance(x + 0.0001, y) - distance) <= 0.000100001);
      assert.ok(Math.abs(heartDistance(x, y + 0.0001) - distance) <= 0.000100001);
    }
  }
  for (const x of [0, 0.1, 0.25, 0.49, 0.75]) {
    assert.ok(Math.abs(heartDistance(x, 1 - x - 0.00001)
      - heartDistance(x, 1 - x + 0.00001)) < 0.000021);
  }
});

test('heart scale and a finite halo fit between mixed-aspect neighboring photos', () => {
  const heartHeight = 0.75 + Math.SQRT2 / 4;
  for (const width of [0.05, 0.5, 2, 12]) {
    for (const slot of [0.1, 1, 4, 20]) {
      for (const currentAspect of [0.35, 0.75, 1, 1.5, 3]) {
        for (const nextAspect of [0.35, 0.75, 1, 1.5, 3]) {
          const { gap, size } = safeHeartSize(width, slot, currentAspect, nextAspect);
          assert.ok(Number.isFinite(gap) && Number.isFinite(size));
          assert.ok(size >= 0 && size <= width * 0.32);
          assert.ok(size <= Math.max(0, gap) * 0.4);
          assert.ok((heartHeight + 0.6) * size <= Math.max(0, gap),
            'a halo extending 0.3 size above and below remains outside the photos');
          assert.deepEqual(safeHeartSize(width, slot, nextAspect, currentAspect), { gap, size });
        }
      }
    }
  }
  assert.equal(safeHeartSize(2, 1, 0.5, 0.5).size, 0);
  assert.equal(safeHeartSize(1, 1, 1, 1).size, 0);
  assert.equal(safeHeartSize(1, -1, 1, 1).size, 0);
  assert.equal(safeHeartSize(1, 100, 1, 1).size, 0.32);
});

test('falling hearts occupy the slight-zoom stage before readable photos', () => {
  assert.equal(heartStage(0.45), 0, 'far-view fibres remain plain light');
  assert.equal(heartStage(0.8), 0);
  assert.equal(heartStage(2.2), 1);
  assert.equal(heartStage(8), 1);
  assert.equal(photoStage(8), 0, 'hearts are fully visible while photos stay hidden');
  assert.equal(photoStage(12), 0);
  assert.equal(heartStage(18), 0);
  assert.equal(heartStage(28), 0, 'readable photos do not carry the previous gap icons');
  assert.equal(photoStage(28), 1);
  for (const width of [-10, 0, 0.8, 2.2, 8, 12, 18, 28, 100]) {
    for (const stage of [heartStage, photoStage]) {
      assert.ok(stage(width) >= 0 && stage(width) <= 1);
      assert.ok(Math.abs(stage(width - 0.00001) - stage(width + 0.00001)) < 0.00005,
        'zoom transitions must not pop');
    }
  }
  for (let i = 0; i < 800; i++) {
    const width = i / 100;
    assert.ok(heartStage(width + 0.01) >= heartStage(width) - 1e-12);
  }
  for (let width = 8; width <= 30; width += 0.01) {
    assert.ok(heartStage(width + 0.01) <= heartStage(width) + 1e-12);
    assert.ok(photoStage(width + 0.01) >= photoStage(width) - 1e-12);
  }
});

test('falling hearts have staggered pixel spacing and gentle camera-independent speed', () => {
  const phases = new Set();
  for (let i = 0; i <= 100; i++) {
    const seed = i / 101;
    for (const time of [-100, 0, 0.2, 15, 24, 3600]) {
      const fall = heartFall(seed, time);
      for (const value of Object.values(fall)) assert.ok(Number.isFinite(value));
      assert.ok(fall.periodPx >= 120 && fall.periodPx < 260);
      assert.ok(fall.speedPx >= 35 && fall.speedPx < 60);
      assert.ok(fall.sizePx >= 8 && fall.sizePx < 12);
      assert.ok(fall.offsetPx >= 0 && fall.offsetPx < fall.periodPx);
      assert.deepEqual(heartFall(seed, time), fall, 'a paused clock holds all glyphs');
    }
    phases.add(heartFall(seed, 0).offsetPx.toFixed(4));
  }
  assert.ok(phases.size > 95, 'adjacent fibres must not fall as a horizontal row');
});

test('the wrapping phase moves heart centres downward and repeats without a jump', () => {
  const wrap = (value, period) => value - period * Math.floor(value / period);
  for (const seed of [0, 0.025, 0.19, 0.5, 0.75, 0.999]) {
    const time = 2.25, dt = 0.002;
    const before = heartFall(seed, time), after = heartFall(seed, time + dt);
    const downBefore = wrap(-before.offsetPx, before.periodPx);
    const downAfter = wrap(-after.offsetPx, after.periodPx);
    const displacement = wrap(downAfter - downBefore, before.periodPx);
    assert.ok(Math.abs(displacement - before.speedPx * dt) < 1e-10,
      'positive distance down the curtain must increase with time');
    const repeat = heartFall(seed, time + before.periodPx / before.speedPx);
    const phaseDifference = Math.abs(repeat.offsetPx - before.offsetPx);
    assert.ok(Math.min(phaseDifference, before.periodPx - phaseDifference) < 1e-10);
    for (const ppu of [0.25, 1, 10, 100]) {
      const worldSpeed = before.speedPx / ppu;
      assert.ok(Math.abs(worldSpeed * ppu - before.speedPx) < 1e-12,
        'world conversion preserves the intended screen-space fall');
    }
  }
});
