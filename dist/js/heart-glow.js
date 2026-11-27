// Analytic distance to a rounded, upright heart. Coordinates have their tip at
// (0, 0), cleft at (0, 1), and bounds x = +/-0.603554, y = [0, 1.103554].
// Negative distances are inside. Keep this math identical to HEART_GLOW_GLSL.
export function heartDistance(x, y) {
  x = Math.abs(x);
  if (x + y > 1) {
    return Math.hypot(x - 0.25, y - 0.75) - Math.SQRT2 / 4;
  }
  const projection = 0.5 * Math.max(x + y, 0);
  return Math.min(Math.hypot(x, y - 1), Math.hypot(x - projection, y - projection))
    * Math.sign(x - y);
}

// Images are vertically centered in consecutive slots. Fit the heart to the
// actual free space between their edges; a tall portrait may leave none.
// `size` is the SDF coordinate scale. A halo limited to 0.3 * size outside the
// silhouette fits well within the gap when centered at the gap's midpoint.
export function safeHeartSize(photoWidth, slot, currentAspect, nextAspect) {
  const gap = slot - 0.5 * (photoWidth / currentAspect + photoWidth / nextAspect);
  const size = Math.max(0, Math.min(photoWidth * 0.32, Math.max(gap, 0) * 0.4));
  return { gap, size };
}

function smoothRange(low, high, value) {
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

// The falling glyphs belong to the brief zoom stage before photos open. All
// inputs are projected CSS pixels, so desktop and high-DPI displays agree.
export function heartStage(photoWidthPx) {
  return smoothRange(0.8, 2.2, photoWidthPx)
    * (1 - smoothRange(8, 18, photoWidthPx));
}

export function photoStage(photoWidthPx) {
  return smoothRange(12, 28, photoWidthPx);
}

// offsetPx is a wrapping phase: add it to distance down from the curtain top.
// The nearest zero moves downward at speedPx as time increases. Screen-space
// periods and speeds keep the fall gentle while the camera approaches. Time
// must use the animation's pausable clock, rather than wall-clock time.
export function heartFall(seed, time) {
  const fract = value => value - Math.floor(value);
  const periodPx = 120 + 140 * fract(seed * 7.13 + 0.31);
  const speedPx = 35 + 25 * fract(seed * 11.71 + 0.23);
  const sizePx = 8 + 4 * fract(seed * 5.31 + 0.17);
  const phase = seed * periodPx - time * speedPx;
  const offsetPx = phase - periodPx * Math.floor(phase / periodPx);
  return { periodPx, speedPx, offsetPx, sizePx };
}

export const HEART_GLOW_GLSL = `
float heartDistance(vec2 p) {
  p.x = abs(p.x);
  if (p.x + p.y > 1.0) {
    return length(p - vec2(0.25, 0.75)) - 0.3535533905932738;
  }
  float projection = 0.5 * max(p.x + p.y, 0.0);
  return min(length(p - vec2(0.0, 1.0)), length(p - vec2(projection)))
    * sign(p.x - p.y);
}
vec2 heartGap(float photoWidth, float slot, float currentAspect, float nextAspect) {
  float gap = slot - 0.5 * (photoWidth / currentAspect + photoWidth / nextAspect);
  float size = max(0.0, min(photoWidth * 0.32, max(gap, 0.0) * 0.4));
  return vec2(gap, size);
}
float heartStage(float photoWidthPx) {
  return smoothstep(0.8, 2.2, photoWidthPx)
    * (1.0 - smoothstep(8.0, 18.0, photoWidthPx));
}
float photoStage(float photoWidthPx) {
  return smoothstep(12.0, 28.0, photoWidthPx);
}
vec4 heartFall(float seed, float time) {
  float periodPx = 120.0 + 140.0 * fract(seed * 7.13 + 0.31);
  float speedPx = 35.0 + 25.0 * fract(seed * 11.71 + 0.23);
  float sizePx = 8.0 + 4.0 * fract(seed * 5.31 + 0.17);
  float offsetPx = mod(seed * periodPx - time * speedPx, periodPx);
  return vec4(periodPx, speedPx, offsetPx, sizePx);
}
`;
