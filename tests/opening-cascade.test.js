import test from 'node:test';
import assert from 'node:assert/strict';
import { openingCascadeAt } from '../dist/js/opening-cascade.js';

test('the native curtain stays dark before light begins to fall', () => {
  for (const x of [-9, -4, 0, 3, 9]) {
    for (const seed of [0, .2, .5, .95, 1]) {
      for (const y of [0, 4, 10, 15]) {
        const value = openingCascadeAt(x, y, seed, 4);
        assert.equal(value.visibility, 0);
        assert.equal(value.head, 0);
      }
    }
  }
});

test('light heads accelerate down the fibres instead of moving a complete shape', () => {
  const samples = [4.7, 5.2, 5.7, 6.2].map(t => openingCascadeAt(0, 8, .6, t));
  for (let i = 1; i < samples.length; i++) {
    assert.ok(samples[i].y < samples[i - 1].y);
    assert.ok(samples[i].velocity > samples[i - 1].velocity);
  }
  const falls = samples.slice(1).map((v, i) => samples[i].y - v.y);
  assert.ok(falls[2] > falls[1] && falls[1] > falls[0]);
  const delays = [-9, -4, 0, 3, 9].map(x => openingCascadeAt(x, 8, .6, 5).delay);
  assert.ok(Math.max(...delays) - Math.min(...delays) > .5, 'separate sections arrive at different times');
  assert.notEqual(openingCascadeAt(0, 8, .1, 5).y, openingCascadeAt(0, 8, .9, 5).y);
});

test('a fibre lights from the top down, leaving a fading wake', () => {
  const top = openingCascadeAt(0, 13, .6, 5);
  const floor = openingCascadeAt(0, 0, .6, 5);
  assert.ok(top.visibility > 0 && top.wake > 0);
  assert.equal(floor.visibility, 0);
  const headY = openingCascadeAt(0, 0, .6, 5).y;
  const head = openingCascadeAt(0, headY, .6, 5);
  const fresh = openingCascadeAt(0, headY + 1, .6, 5);
  const old = openingCascadeAt(0, headY + 5, .6, 5);
  assert.ok(head.head > old.head);
  assert.ok(fresh.wake > old.wake);
});

test('all layers settle exactly into the original curtain without an end-frame jump', () => {
  for (const x of [-9, 0, 9]) for (const seed of [0, .5, 1]) {
    for (const y of [0, 7.5, 15]) for (const layer of [-1, 0, 1]) {
      const end = openingCascadeAt(x, y, seed, 8, 18, 15, layer);
      assert.equal(end.visibility, 1);
      assert.equal(end.head, 0);
      assert.ok(openingCascadeAt(x, y, seed, 7.999, 18, 15, layer).visibility > .9999);
    }
  }
});

test('the field stays bounded and freezes deterministically with the opening clock', () => {
  for (let t = 0; t <= 8.01; t += .03) {
    for (const y of [0, 5, 10, 15]) for (const seed of [0, .35, 1]) {
      const v = openingCascadeAt(3, y, seed, t);
      for (const field of ['visibility', 'head', 'wake', 'impact']) assert.ok(Number.isFinite(v[field]) && v[field] >= 0 && v[field] <= 1);
    }
  }
  assert.deepEqual(openingCascadeAt(3, 8, .35, 5.4), openingCascadeAt(3, 8, .35, 5.4));
});

test('the contact light follows physical arrival instead of flashing before a strand reaches the floor', () => {
  const contacts = [];
  for (const x of [-9, -3, 0, 5, 9]) for (const seed of [.1, .5, .95]) {
    const time = openingCascadeAt(x, 1.05, seed, 5).contactTime;
    const contact = openingCascadeAt(x, 1.05, seed, time);
    assert.ok(Math.abs(contact.y - 1.05) < 1e-10);
    assert.ok(contact.impact < 1e-12);
    assert.equal(openingCascadeAt(x, 1.05, seed, time - .1).impact, 0);
    const peak = openingCascadeAt(x, 1.05, seed, time + .15).impact;
    assert.ok(peak > .5 && peak < 1);
    assert.ok(openingCascadeAt(x, 1.05, seed, time + .7).impact < peak);
    contacts.push(time);
  }
  assert.ok(Math.max(...contacts) - Math.min(...contacts) > .5, 'contact flashes are staggered across the curtain');
});

test('contact light ends smoothly before native waterfall interaction resumes', () => {
  for (const x of [-9, 0, 9]) for (const seed of [0, .5, 1]) {
    const before = openingCascadeAt(x, 1.05, seed, 7.999).impact;
    assert.ok(before >= 0 && before < .00001);
    assert.equal(openingCascadeAt(x, 1.05, seed, 8).impact, 0);
    assert.equal(openingCascadeAt(x, 1.05, seed, 10).impact, 0);
    assert.deepEqual(openingCascadeAt(x, 1.05, seed, 6.4), openingCascadeAt(x, 1.05, seed, 6.4));
  }
});
