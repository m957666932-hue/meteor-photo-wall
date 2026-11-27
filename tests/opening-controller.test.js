import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpeningController, openingMode, OPENING_SEEN_KEY } from '../dist/js/opening-controller.js';

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test('first visit, replay, reduced motion and story links choose the intended opening', () => {
  const storage = memoryStorage();
  assert.equal(openingMode({ storage }), 'full');
  storage.setItem(OPENING_SEEN_KEY, '1');
  assert.equal(openingMode({ storage }), 'repeat');
  assert.equal(openingMode({ storage, search: '?intro=replay' }), 'full');
  for (const option of [{ enabled: false }, { reduced: true }, { search: '?intro=off' }, { hash: '#/story/my-college/1' }]) {
    assert.equal(openingMode({ storage, ...option }), 'off');
  }
  assert.equal(openingMode({ reduced: true, search: '?intro=replay' }), 'full');
  assert.equal(openingMode({ hash: '#/story/a/1', search: '?intro=replay' }), 'off');
});

test('opening starts only when assets are ready and finishes at eight seconds', () => {
  const storage = memoryStorage(), intro = createOpeningController({ storage });
  intro.advance(4);
  assert.equal(intro.state.time, 0);
  assert.equal(storage.getItem(OPENING_SEEN_KEY), null);
  intro.start(); intro.advance(5);
  assert.equal(intro.state.active, true);
  assert.ok(intro.state.reveal > 0 && intro.state.reveal < 1);
  assert.ok(intro.state.caption > 0);
  intro.advance(2.999);
  assert.ok(intro.state.reveal > .999);
  intro.advance(.001);
  assert.equal(intro.state.active, false);
  assert.equal(intro.state.reveal, 1);
  assert.equal(intro.state.identity, 1);
  assert.equal(intro.state.amount, 0);
  assert.equal(intro.state.camera, 0);
  assert.equal(storage.getItem(OPENING_SEEN_KEY), '1');
});

test('skipping freezes the current light trajectory and smoothly releases the scene', () => {
  for (const age of [.3, 3.5, 5.3, 7.2]) {
    const intro = createOpeningController(); intro.start(); intro.advance(age);
    const before = intro.state;
    intro.skip();
    assert.equal(intro.state.visualTime, before.visualTime);
    assert.equal(intro.state.reveal, before.reveal);
    intro.advance(.325);
    const middle = intro.state;
    assert.ok(middle.reveal > before.reveal && middle.reveal < 1);
    assert.ok(middle.amount < before.amount);
    assert.equal(middle.visualTime, before.visualTime);
    intro.skip(); // repeated gestures must not reset or extend the transition
    intro.advance(.325);
    assert.equal(intro.state.active, false);
    assert.equal(intro.state.reveal, 1);
  }
});

test('returning visitors get a brief fade and storage failures never block the album', () => {
  const storage = memoryStorage(); storage.setItem(OPENING_SEEN_KEY, '1');
  const repeat = createOpeningController({ storage }); repeat.start(); repeat.advance(.6);
  assert.equal(repeat.state.mode, 'repeat'); assert.equal(repeat.state.amount, 0);
  assert.ok(repeat.state.reveal > 0 && repeat.state.reveal < 1);
  repeat.advance(.6); assert.equal(repeat.state.active, false);
  const restricted = { getItem() { throw Error('restricted'); }, setItem() { throw Error('restricted'); } };
  const fresh = createOpeningController({ storage: restricted });
  assert.equal(fresh.state.mode, 'full'); fresh.start(); fresh.skip();
  assert.doesNotThrow(() => fresh.advance(1));
  assert.equal(fresh.state.active, false);
});

test('disabled opening exposes the complete scene and invalid time steps do not move it', () => {
  const disabled = createOpeningController({ enabled: false });
  assert.equal(disabled.state.active, false); assert.equal(disabled.state.reveal, 1);
  assert.equal(disabled.state.caption, 0); assert.equal(disabled.state.amount, 0);
  const intro = createOpeningController(); intro.start();
  for (const dt of [NaN, Infinity, -1, 0]) intro.advance(dt);
  assert.equal(intro.state.time, 0);
});

test('manual replay restarts a completed or skipped opening without reloading or erasing the seen preference', () => {
  const storage = memoryStorage(), intro = createOpeningController({ storage });
  intro.start(); intro.advance(8);
  assert.equal(intro.state.active, false);
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.equal(intro.replay(), true);
    assert.equal(intro.state.mode, 'full');
    assert.equal(intro.state.time, 0);
    assert.equal(intro.state.reveal, 0);
    assert.equal(intro.state.identity, 0);
    assert.equal(intro.state.active, true);
    intro.advance(3);
    assert.equal(intro.state.phase, 'approach');
    intro.skip(); intro.advance(.65);
    assert.equal(intro.state.active, false);
    assert.equal(storage.getItem(OPENING_SEEN_KEY), '1');
  }
});

test('explicit replay works after a brief or reduced-motion entrance while comparison scenes remain disabled', () => {
  const storage = memoryStorage(); storage.setItem(OPENING_SEEN_KEY, '1');
  for (const options of [{ storage }, { reduced: true }, { search: '?intro=off' }]) {
    const intro = createOpeningController(options);
    assert.equal(intro.replay(), true);
    intro.advance(.5);
    assert.equal(intro.state.mode, 'full'); assert.equal(intro.state.active, true);
    assert.equal(intro.state.phase, 'answer'); assert.equal(intro.state.reveal, 0);
  }
  const comparison = createOpeningController({ enabled: false });
  assert.equal(comparison.replay(), false); assert.equal(comparison.state.active, false);
});
