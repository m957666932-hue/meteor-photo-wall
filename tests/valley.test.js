import test from 'node:test';
import assert from 'node:assert/strict';
import { valleyHeart } from '../dist/js/valley.js';

const worldY = y => 8.3 + (y - 0.551776695) * 7.2;

test('the gathered curtain heart preserves two lobes, a cleft and a narrow tip', () => {
  for (const time of [0, 5, 7, 9, 15, 23]) {
    const body = (x, y) => valleyHeart(x * 7.2, worldY(y), time)[0];
    assert.ok(body(-0.25, 1) > 0.95, 'left lobe remains bright');
    assert.ok(body(0.25, 1) > 0.95, 'right lobe remains bright');
    assert.ok(body(0, 1.08) < 0.08, 'upper cleft stays open');
    assert.ok(body(0, 0.5) > 0.99, 'the light fills the heart interior');
    assert.ok(body(0, 0.08) > 0.78, 'the lower point remains connected');
    assert.ok(body(0.3, 0.08) < 0.01, 'the heart narrows toward its point');
    assert.ok(body(0, -0.15) < 0.01, 'the point dissolves before the floor');
    assert.ok(body(0.85, 0.7) < 0.01, 'light does not fill the whole curtain');
  }
});

test('the large heart field stays bounded, symmetric and broadly feathered', () => {
  for (let x = 0; x <= 10; x += 0.37) {
    for (let y = -2; y <= 18; y += 0.41) {
      for (const time of [-26.001, 0, 4, 8, 16, 25.999, 3600]) {
        const field = valleyHeart(x, y, time);
        for (const value of field) assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
        assert.deepEqual(field, valleyHeart(-x, y, time));
        for (const delta of [[0.0001, 0], [0, 0.0001]]) {
          const nearby = valleyHeart(x + delta[0], y + delta[1], time);
          assert.ok(Math.abs(nearby[0] - field[0]) < 0.0003, 'body has no hard cut-out edge');
          assert.ok(Math.abs(nearby[1] - field[1]) < 0.0003, 'broad rim stays continuous');
        }
      }
    }
  }
  const edgeSamples = [];
  for (let x = 3.4; x <= 5.2; x += 0.05) edgeSamples.push(valleyHeart(x, worldY(0.75), 7)[0]);
  assert.ok(edgeSamples.filter(value => value > 0.1 && value < 0.9).length >= 10,
    'the side boundary spreads over at least half a world unit');
});

test('the heart gathers, holds and dissolves gently across a complete cycle', () => {
  const presence = time => valleyHeart(0, 8.3, time)[2];
  assert.ok(presence(0) > 0.35 && presence(0) < 0.45,
    'a frozen reduced-motion opening still has a visible heart');
  for (const time of [5, 6, 7, 8, 9]) assert.equal(presence(time), 1);
  for (const time of [19, 20, 21, 22, 23]) assert.equal(presence(time), 0.08);
  for (let time = 0; time < 5; time += 0.05) assert.ok(presence(time + 0.05) >= presence(time));
  for (let time = 9; time < 19; time += 0.05) assert.ok(presence(time + 0.05) <= presence(time));
  for (const time of [-3, 0, 5, 9, 19, 23, 26]) {
    const before = valleyHeart(4, 10, time - 0.0001);
    const after = valleyHeart(4, 10, time + 0.0001);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(after[i] - before[i]) < 0.0001);
  }
  for (const time of [-100, 0, 2.4, 7, 18.2, 25.999]) {
    const field = valleyHeart(3.7, 10.4, time), repeat = valleyHeart(3.7, 10.4, time + 26);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(field[i] - repeat[i]) < 1e-12);
  }
});
