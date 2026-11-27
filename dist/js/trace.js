import { clamp } from './math.js';

// Zero velocity and acceleration at both ends join the ordinary camera gently.
export function traceSample(elapsed, duration, fromLs, targetLs) {
  const progress = clamp(elapsed / Math.max(.001, duration), 0, 1);
  const ease = clamp(progress ** 3 * (10 + progress * (-15 + 6 * progress)), 0, 1);
  return { progress, ease, ls: fromLs + (targetLs - fromLs) * ease, done: progress >= 1 };
}

// Changing depth must not push the target off screen as the valley flattens.
export function tracePosition(point, offset, fromDistance, distance, ease) {
  const remaining = Math.max(.0001, distance) / Math.max(.0001, fromDistance) * (1 - ease);
  return { x: point.x - offset.x * remaining, y: point.y - offset.y * remaining };
}
