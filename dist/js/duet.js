// Two broad, feathered currents inside the existing fibres. Their crossing
// warms gently; the clock is the same pausable clock as the aurora and hearts.
export function duetField(x, y, top, time) {
  const coldPath = top * 0.62 - x * 0.43 + 0.85 * Math.sin(x * 0.3 - time * 0.055);
  const warmPath = top * 0.58 + x * 0.39 + 0.65 * Math.sin(x * 0.25 + time * 0.045 + 1.4);
  const coldWidth = 1.55 + 0.24 * Math.sin(x * 0.37 + 0.6);
  const warmWidth = 1.7 + 0.3 * Math.sin(x * 0.29 + 1.1);
  const cold = Math.exp(-Math.pow((y - coldPath) / coldWidth, 2));
  const warm = Math.exp(-Math.pow((y - warmPath) / warmWidth, 2));
  return [cold, warm, cold * warm];
}

export const DUET_GLSL = `
vec3 duetField(float x, float y, float top, float time) {
  float coldPath = top * .62 - x * .43 + .85 * sin(x * .3 - time * .055);
  float warmPath = top * .58 + x * .39 + .65 * sin(x * .25 + time * .045 + 1.4);
  float coldWidth = 1.55 + .24 * sin(x * .37 + .6);
  float warmWidth = 1.7 + .3 * sin(x * .29 + 1.1);
  float cold = exp(-pow((y - coldPath) / coldWidth, 2.));
  float warm = exp(-pow((y - warmPath) / warmWidth, 2.));
  return vec3(cold, warm, cold * warm);
}
vec3 duetPalette(vec3 field) {
  vec3 moon = vec3(.39, .64, 1.);
  vec3 rose = vec3(1., .52, .46);
  vec3 color = (moon * field.x + rose * field.y + vec3(.15, .22, .55) * .12)
    / (.12 + field.x + field.y);
  return mix(color, vec3(1., .86, .73), field.z * .68);
}
`;
