import { openingAt } from './opening.js';
import { smooth } from './math.js';

export const OPENING_SEEN_KEY = 'undertow.opening.seen.v1';

// A local preference only. Restricted storage must never prevent the album
// from opening, and a story link always reaches its destination directly.
export function openingMode({ enabled = true, reduced = false, search = '', hash = '', storage } = {}) {
  const setting = new URLSearchParams(search).get('intro');
  if (!enabled || setting === 'off' || hash.startsWith('#/story/')) return 'off';
  if (setting === 'replay') return 'full';
  if (reduced) return 'off';
  try { if (storage?.getItem(OPENING_SEEN_KEY) === '1') return 'repeat'; } catch { /* private browsing */ }
  return 'full';
}

export function createOpeningController(options = {}) {
  let mode = openingMode(options);
  let elapsed = 0, started = false, complete = mode === 'off';
  let skipFrom = null, skipElapsed = 0, recorded = false;
  const sample = () => {
    if (complete) return { mode, time: elapsed, visualTime: 8, active: false,
      reveal: 1, identity: 1, caption: 0, amount: 0, camera: 0, curtainIntro: 99 };
    if (skipFrom) {
      const blend = smooth(0, .65, skipElapsed);
      return { ...skipFrom, active: true, amount: skipFrom.amount * (1 - blend),
        reveal: skipFrom.reveal + (1 - skipFrom.reveal) * blend,
        identity: skipFrom.identity + (1 - skipFrom.identity) * blend,
        caption: skipFrom.caption * (1 - blend), camera: skipFrom.camera * (1 - blend),
        curtainIntro: skipFrom.curtainIntro + (4 - skipFrom.curtainIntro) * blend };
    }
    if (mode === 'repeat') {
      const reveal = smooth(0, 1.2, elapsed);
      return { mode, time: elapsed, visualTime: 8, active: true, reveal,
        identity: smooth(.2, 1.2, elapsed), caption: 0, amount: 0,
        camera: .08 * (1 - reveal), curtainIntro: elapsed * 3.4 };
    }
    const value = openingAt(elapsed);
    return { ...value, mode, time: elapsed, visualTime: elapsed, active: true,
      amount: 1, camera: .22 * (1 - smooth(1.5, 7.8, elapsed)),
      curtainIntro: Math.max(0, elapsed - 5.9) * 1.75 };
  };
  function finish() {
    complete = true;
    if (recorded) return;
    recorded = true;
    try { options.storage?.setItem(OPENING_SEEN_KEY, '1'); } catch { /* optional preference */ }
  }
  return {
    get state() { return sample(); },
    start() { started = true; },
    advance(dt) {
      if (!started || complete || !Number.isFinite(dt) || dt <= 0) return sample();
      if (skipFrom) { skipElapsed += dt; if (skipElapsed >= .65) finish(); }
      else { elapsed += dt; if (elapsed >= (mode === 'repeat' ? 1.2 : 8)) finish(); }
      return sample();
    },
    skip() {
      if (complete || skipFrom) return;
      skipFrom = sample();
      // Treat a deliberate skip as a seen opening, without delaying input
      // behind a new eight-second sequence on the following visit.
      try { options.storage?.setItem(OPENING_SEEN_KEY, '1'); } catch { /* optional preference */ }
    },
    replay() {
      if (options.enabled === false) return false;
      mode = 'full'; elapsed = 0; started = true; complete = false;
      skipFrom = null; skipElapsed = 0; recorded = false;
      return true;
    },
    finish,
  };
}
