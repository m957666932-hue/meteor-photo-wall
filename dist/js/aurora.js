// One light field for the hanging fibres and the floor. A broad diagonal ridge
// gives the still composition a focus; loose, staggered clouds drift down it.
// Each part fades at its own 24-second wrap, with a broad tail and a dim landing.
export function auroraField(x, y, top, time, tide = 1) {
  const crest = top * 0.62 - x * 0.43 + 0.85 * Math.sin(x * 0.3 - time * 0.055);
  const width = 1.15 + 0.28 * Math.sin(x * 0.37 + 0.6);
  const ridge = Math.exp(-Math.pow((y - crest) / width, 2));
  const stagger = 0.075 * Math.sin(x * 0.18) + 0.03 * Math.sin(x * 0.43 + 0.7);
  const phase = ((time / 24 + 0.16 + stagger) % 1 + 1) % 1;
  const envelope = Math.pow(Math.sin(Math.PI * phase), 2);
  const front = top + 5 - (top + 11) * phase;
  const spread = 2 + 1.5 * phase + 0.45 * Math.pow(Math.sin(x * 0.31 + 0.8), 2);
  const core = Math.exp(-Math.pow((y - front) / spread, 2));
  const tail = Math.exp(-Math.pow((y - front - 2.6) / (spread * 1.8), 2));
  const cloud = (0.72 * core + 0.28 * tail) * (0.85 + 0.15 * Math.sin(x * 0.21 + phase * Math.PI * 2));
  const height = Math.min(1, Math.max(0, y / Math.max(Math.abs(top), 0.001) / 0.62));
  const landing = 0.25 + 0.75 * height * height * (3 - 2 * height);
  const wave = cloud * envelope * landing * Math.min(1, Math.max(0, tide));
  return [ridge, wave];
}

export const AURORA_GLSL = `
vec2 auroraField(float x, float y, float top, float time, float tide) {
  float crest = top * .62 - x * .43 + .85 * sin(x * .3 - time * .055);
  float width = 1.15 + .28 * sin(x * .37 + .6);
  float ridge = exp(-pow((y - crest) / width, 2.));
  float stagger = .075 * sin(x * .18) + .03 * sin(x * .43 + .7);
  float phase = fract(time / 24. + .16 + stagger);
  float envelope = pow(sin(3.14159265359 * phase), 2.);
  float front = top + 5. - (top + 11.) * phase;
  float spread = 2. + 1.5 * phase + .45 * pow(sin(x * .31 + .8), 2.);
  float core = exp(-pow((y - front) / spread, 2.));
  float tail = exp(-pow((y - front - 2.6) / (spread * 1.8), 2.));
  float cloud = (.72 * core + .28 * tail) * (.85 + .15 * sin(x * .21 + phase * 6.28318530718));
  float height = clamp(y / max(abs(top), .001) / .62, 0., 1.);
  float landing = .25 + .75 * height * height * (3. - 2. * height);
  float wave = cloud * envelope * landing * clamp(tide, 0., 1.);
  return vec2(ridge, wave);
}
`;
