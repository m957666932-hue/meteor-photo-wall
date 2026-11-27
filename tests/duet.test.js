import test from 'node:test';
import assert from 'node:assert/strict';
import { duetField } from '../dist/js/duet.js';

test('two feathered currents remain distinct at the sides and share a warm crossing', () => {
  for (const time of [0, 20, 60, 240]) {
    for (const x of [-7, 7]) {
      const peaks = [0, 1].map(channel => {
        let peak = { y: 0, amount: 0 };
        for (let y = 0; y <= 17; y += .025) {
          const amount = duetField(x, y, 15, time)[channel];
          if (amount > peak.amount) peak = { y, amount };
        }
        return peak;
      });
      assert.ok(Math.abs(peaks[0].y - peaks[1].y) > 3.5);
      assert.ok(peaks.every(p => p.amount > .99));
    }
    let meeting = 0;
    for (let x = -3; x <= 3; x += .1) for (let y = 7; y <= 11; y += .1)
      meeting = Math.max(meeting, duetField(x, y, 15, time)[2]);
    assert.ok(meeting > .95, 'the two currents actually meet inside the curtain');
  }
});

test('the shared light remains bounded and continuous without phase resets', () => {
  for (const time of [0, 24, 120, 3600]) for (const x of [-12, -5, 0, 5, 12])
    for (const y of [0, 4, 8, 12, 15]) {
      const current = duetField(x, y, 15, time);
      const next = duetField(x, y, 15, time + .016);
      current.forEach((v, i) => {
        assert.ok(Number.isFinite(v) && v >= 0 && v <= 1);
        assert.ok(Math.abs(next[i] - v) < .002, 'no sudden colour jump at a frame boundary');
      });
    }
});
