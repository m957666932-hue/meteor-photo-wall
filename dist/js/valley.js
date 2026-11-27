import { heartDistance } from './heart-glow.js';

const CYCLE = 26;
const TWO_PI = Math.PI * 2;

function smoothRange(low, high, value) {
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

// A light field within the complete curtain, not a cut-out in its geometry.
// The heart occupies x +/-4.35 and y 4.33..12.27 in curtain world coordinates.
// body and rim are spatial masks; presence is their shared gathering envelope.
// Keep the body brighter than the broad rim so the light feels gathered inside
// the fibres rather than drawn as an independent neon outline.
export function valleyHeart(x, y, time) {
  const phase = TWO_PI * time / CYCLE;
  const p = time + 3 - CYCLE * Math.floor((time + 3) / CYCLE);
  const presence = 0.08 + 0.92 * smoothRange(0, 8, p)
    * (1 - smoothRange(12, 22, p));
  const edge = 0.010 * Math.cos(0.65 * x) * Math.sin(0.55 * y + phase)
    + 0.006 * Math.cos(1.10 * x) * Math.sin(0.28 * y - 2 * phase);
  const feather = 0.090 + 0.020 * Math.sin(0.41 * y + 0.20 * Math.cos(phase));
  const distance = heartDistance(x / 7.2, (y - 8.3) / 7.2 + 0.551776695) + edge;
  const body = 1 - smoothRange(-feather, feather, distance);
  const rim = Math.exp(-Math.abs(distance) * 10)
    * (1 - smoothRange(0.18, 0.34, Math.abs(distance)));
  return [body, rim, presence];
}

// Requires heartDistance(vec2) from HEART_GLOW_GLSL before this declaration.
export const VALLEY_GLSL = `
vec3 valleyHeart(vec2 p, float time) {
  float phase = 6.283185307179586 * time / 26.0;
  float progress = mod(time + 3.0, 26.0);
  float presence = 0.08 + 0.92 * smoothstep(0.0, 8.0, progress)
    * (1.0 - smoothstep(12.0, 22.0, progress));
  float edge = 0.010 * cos(0.65 * p.x) * sin(0.55 * p.y + phase)
    + 0.006 * cos(1.10 * p.x) * sin(0.28 * p.y - 2.0 * phase);
  float feather = 0.090 + 0.020 * sin(0.41 * p.y + 0.20 * cos(phase));
  float distance = heartDistance(vec2(p.x / 7.2,
    (p.y - 8.3) / 7.2 + 0.551776695)) + edge;
  float body = 1.0 - smoothstep(-feather, feather, distance);
  float rim = exp(-abs(distance) * 10.0)
    * (1.0 - smoothstep(0.18, 0.34, abs(distance)));
  return vec3(body, rim, presence);
}
`;
