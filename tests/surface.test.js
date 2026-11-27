import test from 'node:test';
import assert from 'node:assert/strict';
import { surfaceLayer, surfaceDepth, silkOffset } from '../dist/js/surface.js';

test('depth population keeps the dense main curtain and only a few foreground fibres', () => {
  const counts = new Map([[-1, 0], [0, 0], [1, 0]]);
  for (let i = 0; i < 2400; i++) {
    const layer = surfaceLayer((i + 0.5) / 2400);
    assert.ok(counts.has(layer));
    counts.set(layer, counts.get(layer) + 1);
  }
  assert.equal(counts.get(-1), 576);
  assert.equal(counts.get(0), 1608);
  assert.equal(counts.get(1), 216);
  assert.equal(surfaceLayer(0.24), 0);
  assert.equal(surfaceLayer(0.91), 0);
  assert.ok(surfaceDepth(0, 0.1, 16, 0, 20) < surfaceDepth(0, 0.5, 16, 0, 20));
  assert.ok(surfaceDepth(0, 0.5, 16, 0, 20) < surfaceDepth(0, 0.95, 16, 0, 20));
});

test('curved edges recede and the entire surface stays behind a safe camera margin', () => {
  for (const distance of [0.0001, 0.01, 0.5, 1, 3, 6, 9, 15, 40]) {
    for (const time of [0, 5, 19, 60, 300]) {
      for (const seed of [0.1, 0.5, 0.95]) {
        const center = surfaceDepth(0, seed, 16, time, distance);
        for (const x of [-8, 8]) {
          assert.ok(surfaceDepth(x, seed, 16, time, distance) < center - Math.min(distance * distance * 0.01, 1),
            'both sides stay behind the center despite low-frequency folds');
        }
        for (let i = -40; i <= 40; i++) {
          const z = surfaceDepth(i / 5, seed, 16, time, distance);
          assert.ok(Number.isFinite(z));
          assert.ok(z < 0.25 * distance, `camera margin at distance ${distance}`);
        }
      }
    }
  }
});

test('close-ups flatten continuously while distant views retain their depth', () => {
  for (const x of [-8, -3, 0, 4, 8]) {
    for (const seed of [0.1, 0.5, 0.99]) {
      const far = surfaceDepth(x, seed, 16, 11, 20);
      assert.equal(surfaceDepth(x, seed, 16, 11, 50), far);
      assert.ok(Math.abs(surfaceDepth(x, seed, 16, 11, 0.1)) < 0.001);
      let priorMagnitude = 0;
      for (const distance of [0, 0.1, 0.5, 1, 3, 6, 9]) {
        const magnitude = Math.abs(surfaceDepth(x, seed, 16, 11, distance));
        assert.ok(magnitude >= priorMagnitude, 'depth approaches the distant surface without overshoot');
        priorMagnitude = magnitude;
      }
      const before = surfaceDepth(x, seed, 16, 11, 8.999);
      const after = surfaceDepth(x, seed, 16, 11, 9.001);
      assert.ok(Math.abs(after - before) < 0.002, 'camera scale is continuous at its upper limit');
    }
  }
  assert.equal(surfaceDepth(1, 0.9, 16, 1, 0), 0);
  assert.ok(Number.isFinite(surfaceDepth(1, 0.9, 0, 1, 10)));
});

test('silk movement anchors the ceiling and remains smooth and bounded across the waterfall', () => {
  let movingSamples = 0;
  for (const top of [0, 9, 15, 25]) {
    for (const x of [-8, 0, 5]) {
      for (const time of [0, 2, 19, 100]) {
        assert.equal(silkOffset(x, top, top, time, 1), 0);
        assert.equal(silkOffset(x, top + 1, top, time, 1), 0);
        for (const y of [top * 0.9, top * 0.5, 0, -1]) {
          const current = silkOffset(x, y, top, time, 1);
          const next = silkOffset(x, y, top, time + 0.001, 1);
          assert.ok(Number.isFinite(current));
          assert.ok(Math.abs(current) <= 0.540001);
          assert.ok(Math.abs(next - current) < 0.00015, 'no temporal jumps in the folds');
          if (Math.abs(next - current) > 1e-8) movingSamples++;
        }
      }
    }
  }
  assert.ok(movingSamples > 100, 'a frozen result cannot satisfy the continuity check');
  assert.equal(silkOffset(5, 2, 15, 7, 0), 0);
});

test('a disabled surface exactly preserves the flat original and blending scales smoothly', () => {
  for (const amount of [0, -1]) {
    assert.equal(surfaceDepth(5, 0.98, 16, 10, 20, amount), 0);
    assert.equal(silkOffset(5, 2, 15, 10, 1, amount), 0);
  }
  const depth = surfaceDepth(5, 0.98, 16, 10, 20);
  const silk = silkOffset(5, 2, 15, 10, 1);
  assert.equal(surfaceDepth(5, 0.98, 16, 10, 20, 0.5), depth * 0.5);
  assert.equal(silkOffset(5, 2, 15, 10, 1, 0.5), silk * 0.5);
  assert.equal(surfaceDepth(5, 0.98, 16, 10, 20, 2), depth);
});

test('monumental curvature places the left side farther away without temporal jumps', () => {
  for (const seed of [0.1, 0.5, 0.99]) {
    for (const time of [0, 3, 19, 100, 1000]) {
      const left = surfaceDepth(-8, seed, 16, time, 20, 1, 1);
      const right = surfaceDepth(8, seed, 16, time, 20, 1, 1);
      assert.ok(right - left > 6, 'the large-scale asymmetry survives every fold and layer');
      for (const x of [-8, -3, 0, 4, 8]) {
        const depth = surfaceDepth(x, seed, 16, time, 20, 1, 1);
        const next = surfaceDepth(x, seed, 16, time + 0.001, 20, 1, 1);
        assert.ok(Math.abs(next - depth) < 0.000073, 'the same slow fold moves through the large curtain');
      }
    }
  }
});

test('all monumental blends retain a safe camera margin through the highest zoom', () => {
  for (const distance of [0.0001, 0.00931, 0.1, 1, 3, 6, 9, 20, 100]) {
    for (const monument of [0, 0.25, 0.5, 0.75, 1]) {
      for (const time of [0, 7, 19, 60, 300]) {
        for (const seed of [0.1, 0.5, 0.99]) {
          for (let i = -40; i <= 40; i++) {
            const depth = surfaceDepth(i / 5, seed, 16, time, distance, 1, monument);
            assert.ok(Number.isFinite(depth));
            assert.ok(depth <= 1.750001, 'positive depth remains bounded before the close-up fade');
            assert.ok(depth < distance * 0.25, `camera margin at distance ${distance}, blend ${monument}`);
          }
        }
      }
    }
  }
});

test('monument mode preserves the previous volume and supports continuous bounded blending', () => {
  for (const x of [-8, -3, 0, 4, 8]) {
    for (const seed of [0.1, 0.5, 0.99]) {
      const previous = surfaceDepth(x, seed, 16, 7, 20);
      const monumental = surfaceDepth(x, seed, 16, 7, 20, 1, 1);
      assert.equal(surfaceDepth(x, seed, 16, 7, 20, 1, 0), previous);
      assert.equal(surfaceDepth(x, seed, 16, 7, 20, 1, -1), previous);
      assert.equal(surfaceDepth(x, seed, 16, 7, 20, 1, 2), monumental);
      assert.ok(Math.abs(surfaceDepth(x, seed, 16, 7, 20, 1, 0.5) - (previous + monumental) * 0.5) < 1e-12);
      assert.equal(surfaceDepth(x, seed, 16, 7, 20, 0.5, 1), monumental * 0.5);
      assert.equal(surfaceDepth(x, seed, 16, 7, 20, 0, 1), 0);
      assert.equal(surfaceDepth(x, seed, 16, 7, 0, 1, 1), 0);
      assert.ok(Math.abs(surfaceDepth(x, seed, 16, 7, 0.00931, 1, 1)) < 0.000011);
    }
  }
});

test('the embracing valley has two near wings around a recessed center and a deeper rear layer', () => {
  for (const width of [16, 24, 36]) {
    for (const time of [0, 7, 30, 100, 1000]) {
      for (const seed of [0.1, 0.5, 0.99]) {
        const center = surfaceDepth(0, seed, width, time, 20, 1, 1, 1);
        for (const x of [-width / 2, width / 2]) {
          assert.ok(surfaceDepth(x, seed, width, time, 20, 1, 1, 1) > center + 4,
            'both wings surround the viewer even when the slow folds face opposite directions');
        }
      }
      for (const x of [-width / 2, 0, width / 2]) {
        const rear = surfaceDepth(x, 0.1, width, time, 20, 1, 1, 1);
        const main = surfaceDepth(x, 0.5, width, time, 20, 1, 1, 1);
        const front = surfaceDepth(x, 0.99, width, time, 20, 1, 1, 1);
        assert.ok(main - rear > 2.7, 'the rear glow is visibly separated from the dense main curtain');
        assert.ok(front - main > 1.5, 'the sparse near fibres keep their own foreground plane');
      }
    }
  }
});

test('valley depth preserves perspective picking and a safe camera margin at every zoom', () => {
  const focal = 1.6;
  const height = 900;
  for (const distance of [0.0001, 0.00931, 0.1, 1, 3, 6, 9, 20, 100]) {
    for (const valley of [0, 0.25, 0.5, 0.75, 1]) {
      for (const monument of [0, 0.5, 1]) {
        for (const time of [0, 7, 19, 60, 300]) {
          for (const seed of [0.1, 0.5, 0.99]) {
            for (const x of [-12, -9, -3, 0, 5, 9, 12]) {
              const z = surfaceDepth(x, seed, 24, time, distance, 1, monument, valley);
              assert.ok(Number.isFinite(z));
              assert.ok(z <= 2, 'the nearest visible wing has bounded positive depth');
              assert.ok(z < distance * 0.25, 'every fibre stays beyond the camera safety plane');
              const ppu = focal * height / (2 * (distance - z));
              const screenX = (x - 1.2) * ppu;
              const recoveredX = screenX / ppu + 1.2;
              assert.ok(Number.isFinite(screenX) && ppu > 0,
                'projection and picking never cross a perspective singularity');
              assert.ok(Math.abs(recoveredX - x) < 1e-12, 'a projected fibre can be recovered at its own depth');
              if (distance < 0.01) assert.ok(Math.abs(z) < 0.000012,
                'photo close-ups flatten rather than retaining deep rear geometry');
            }
          }
        }
      }
    }
  }
});

test('valley controls preserve old surfaces and smoothly fade both geometry and layer spread', () => {
  for (const x of [-12, -4, 0, 4, 12]) {
    for (const seed of [0.1, 0.5, 0.99]) {
      for (const monument of [0, 0.5, 1]) {
        const prior = surfaceDepth(x, seed, 24, 7, 20, 1, monument);
        const valley = surfaceDepth(x, seed, 24, 7, 20, 1, monument, 1);
        assert.equal(surfaceDepth(x, seed, 24, 7, 20, 1, monument, 0), prior);
        assert.equal(surfaceDepth(x, seed, 24, 7, 20, 1, monument, -1), prior);
        assert.equal(surfaceDepth(x, seed, 24, 7, 20, 1, monument, 2), valley);
        assert.ok(Math.abs(surfaceDepth(x, seed, 24, 7, 20, 1, monument, 0.5)
          - (prior + valley) * 0.5) < 1e-12, 'valley and prior contours blend without a geometry jump');
        assert.equal(surfaceDepth(x, seed, 24, 7, 20, 0.5, monument, 1), valley * 0.5);
        assert.equal(surfaceDepth(x, seed, 24, 7, 20, 0, monument, 1), 0);
        assert.equal(surfaceDepth(x, seed, 24, 7, 0, 1, monument, 1), 0);
        const next = surfaceDepth(x, seed, 24, 7.001, 20, 1, monument, 1);
        assert.ok(Math.abs(next - valley) < 0.000073, 'the valley retains the original slow fold motion');
      }
    }
  }
});
