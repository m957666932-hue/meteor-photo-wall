import test from 'node:test';
import assert from 'node:assert/strict';
import { HEART_WIDTH, HEART_TIP, heartBounds, resolveShape } from '../dist/js/shape.js';

const closeTo = (actual, expected, message) => {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${message}: ${actual} vs ${expected}`);
};

test('heart fibers form finite, symmetric vertical intervals across the complete silhouette', () => {
  let highest = -Infinity;
  for (let i = 0; i <= 1024; i++) {
    const x = HEART_WIDTH * (i / 1024 - 0.5);
    const bounds = heartBounds(x, HEART_WIDTH);
    const mirrored = heartBounds(-x, HEART_WIDTH);
    assert.ok(Number.isFinite(bounds.top) && Number.isFinite(bounds.bottom), `finite bounds at ${x}`);
    assert.ok(bounds.bottom <= bounds.top, `ordered bounds at ${x}`);
    assert.ok(bounds.bottom >= HEART_TIP - 1e-8, `bottom stays above the tip at ${x}`);
    assert.ok(bounds.top <= 15 + 0.001, `top stays below the ceiling at ${x}`);
    closeTo(bounds.top, mirrored.top, 'symmetric top');
    closeTo(bounds.bottom, mirrored.bottom, 'symmetric bottom');
    highest = Math.max(highest, bounds.top);
  }
  assert.ok(highest > 14.99, 'the lobes reach the configured ceiling');
});

test('heart has two upper lobes, a center notch, a bottom tip, and closed side edges', () => {
  const center = heartBounds(0, HEART_WIDTH);
  const leftLobe = heartBounds(-HEART_WIDTH * 0.2, HEART_WIDTH);
  const rightLobe = heartBounds(HEART_WIDTH * 0.2, HEART_WIDTH);
  assert.ok(leftLobe.top > center.top + 1.5, 'left lobe is visibly above the notch');
  assert.ok(rightLobe.top > center.top + 1.5, 'right lobe is visibly above the notch');
  closeTo(center.bottom, HEART_TIP, 'center ends at the heart tip');
  for (const x of [-HEART_WIDTH / 2, HEART_WIDTH / 2]) {
    const edge = heartBounds(x, HEART_WIDTH);
    closeTo(edge.top, edge.bottom, 'side edge closes');
    assert.ok(edge.bottom > center.bottom, 'side edge sits above the tip');
  }
});

test('responsive widths retain heart height and proportions at matching horizontal fractions', () => {
  for (const fraction of [-0.5, -0.35, -0.2, 0, 0.2, 0.35, 0.5]) {
    const reference = heartBounds(fraction * HEART_WIDTH, HEART_WIDTH);
    for (const width of [7.6, 11, 25]) {
      const resized = heartBounds(fraction * width, width);
      closeTo(resized.top, reference.top, 'width preserves upper boundary');
      closeTo(resized.bottom, reference.bottom, 'width preserves lower boundary');
    }
  }
});

test('custom vertical bounds move the tip and ceiling without opening the silhouette', () => {
  const ceiling = 23, tip = 4;
  closeTo(heartBounds(0, HEART_WIDTH, ceiling, tip).bottom, tip, 'custom tip');
  let highest = -Infinity;
  for (let i = 0; i <= 512; i++) {
    const { top, bottom } = heartBounds(HEART_WIDTH * (i / 512 - 0.5), HEART_WIDTH, ceiling, tip);
    assert.ok(bottom >= tip - 1e-8 && bottom <= top);
    assert.ok(top <= ceiling + 0.001);
    highest = Math.max(highest, top);
  }
  assert.ok(highest > ceiling - 0.01, 'custom lobes reach the ceiling');
});

test('heart boundary stays finite and closed beyond its horizontal extent', () => {
  for (const direction of [-1, 1]) {
    const edge = heartBounds(direction * HEART_WIDTH / 2, HEART_WIDTH);
    const outside = heartBounds(direction * HEART_WIDTH, HEART_WIDTH);
    closeTo(outside.top, edge.top, 'outside top clamps to the edge');
    closeTo(outside.bottom, edge.bottom, 'outside bottom clamps to the edge');
  }
});

test('heart is the default while the original curtain remains available through the URL', () => {
  for (const query of ['', '?demo=1', '?shape=heart', '?shape=unknown']) {
    assert.equal(resolveShape(query), 'heart');
  }
  for (const query of ['?shape=curtain', '?demo=1&shape=curtain', '?shape=curtain&demo=1']) {
    assert.equal(resolveShape(query), 'curtain');
  }
});
