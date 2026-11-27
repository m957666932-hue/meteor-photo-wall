// Keep the waterfall's surface geometry identical in CPU picking and the vertex
// shader. Depth recedes as the camera approaches, leaving photo close-ups clear.
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

function surfaceSmooth(low, high, value) {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
}

export function surfaceLayer(seed) {
  return seed < 0.24 ? -1 : seed > 0.91 ? 1 : 0;
}

export function surfaceDepth(x, seed, width, time, distance, amount = 1, monument = 0, valley = 0) {
  const strength = clamp(amount, 0, 1);
  if (strength === 0) return 0;
  const u = clamp(2 * x / Math.max(Math.abs(width), 0.001), -1, 1);
  const layer = surfaceLayer(seed);
  const valleyBlend = clamp(valley, 0, 1);
  const originalLayerDepth = layer < 0 ? -1.6 : layer > 0 ? 1.3 : -0.25;
  const valleyLayerDepth = layer < 0 ? -3 : layer > 0 ? 1.3 : -0.25;
  const layerDepth = originalLayerDepth + (valleyLayerDepth - originalLayerDepth) * valleyBlend;
  const arc = -2.8 * u * u;
  // The far left recedes into darkness while the near right remains safely
  // behind the camera. Both profiles have a maximum positive depth below 1.75.
  const monumentArc = -1.5 * u * u + 3.5 * u - 2.3;
  const priorProfile = arc + (monumentArc - arc) * clamp(monument, 0, 1);
  // A recessed center and approaching wings create one continuous embracing
  // surface. Even the nearest layer plus a fold remains below depth 1.85.
  const valleyArc = -4.9 + 5 * u * u;
  const profile = priorProfile + (valleyArc - priorProfile) * valleyBlend;
  const cameraScale = clamp(Math.max(0, distance) / 9, 0, 1);
  if (cameraScale === 0) return 0;
  return (layerDepth + profile + 0.45 * Math.sin(x * 0.5 - time * 0.16))
    * cameraScale * cameraScale * strength;
}

export function silkOffset(x, y, top, time, motion, amount = 1) {
  const strength = clamp(amount, 0, 1);
  if (strength === 0) return 0;
  const anchor = surfaceSmooth(0, 0.22, (top - y) / Math.max(Math.abs(top), 0.001));
  if (anchor === 0 || motion === 0) return 0;
  return (0.38 * Math.sin(x * 0.5 + y * 0.27 - time * 0.28)
    + 0.16 * Math.sin(x * 0.93 - y * 0.42 + time * 0.19))
    * anchor * motion * strength;
}

export const SURFACE_GLSL = `
float surfaceSmooth(float low, float high, float value) {
  float t = clamp((value - low) / (high - low), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float surfaceLayer(float seed) {
  return seed < 0.24 ? -1.0 : seed > 0.91 ? 1.0 : 0.0;
}
float surfaceDepth(float x, float seed, float width, float time, float distance, float amount, float monument, float valley) {
  float strength = clamp(amount, 0.0, 1.0);
  if (strength == 0.0) return 0.0;
  float u = clamp(2.0 * x / max(abs(width), 0.001), -1.0, 1.0);
  float layer = surfaceLayer(seed);
  float valleyBlend = clamp(valley, 0.0, 1.0);
  float originalLayerDepth = layer < 0.0 ? -1.6 : layer > 0.0 ? 1.3 : -0.25;
  float valleyLayerDepth = layer < 0.0 ? -3.0 : layer > 0.0 ? 1.3 : -0.25;
  float layerDepth = originalLayerDepth + (valleyLayerDepth - originalLayerDepth) * valleyBlend;
  float arc = -2.8 * u * u;
  float monumentArc = -1.5 * u * u + 3.5 * u - 2.3;
  float priorProfile = arc + (monumentArc - arc) * clamp(monument, 0.0, 1.0);
  float valleyArc = -4.9 + 5.0 * u * u;
  float profile = priorProfile + (valleyArc - priorProfile) * valleyBlend;
  float cameraScale = clamp(max(0.0, distance) / 9.0, 0.0, 1.0);
  if (cameraScale == 0.0) return 0.0;
  return (layerDepth + profile + 0.45 * sin(x * 0.5 - time * 0.16))
    * cameraScale * cameraScale * strength;
}
float surfaceDepth(float x, float seed, float width, float time, float distance, float amount, float monument) {
  return surfaceDepth(x, seed, width, time, distance, amount, monument, 0.0);
}
float surfaceDepth(float x, float seed, float width, float time, float distance, float amount) {
  return surfaceDepth(x, seed, width, time, distance, amount, 0.0);
}
float silkOffset(float x, float y, float top, float time, float motion, float amount) {
  float strength = clamp(amount, 0.0, 1.0);
  if (strength == 0.0) return 0.0;
  float anchor = surfaceSmooth(0.0, 0.22, (top - y) / max(abs(top), 0.001));
  if (anchor == 0.0 || motion == 0.0) return 0.0;
  return (0.38 * sin(x * 0.5 + y * 0.27 - time * 0.28)
    + 0.16 * sin(x * 0.93 - y * 0.42 + time * 0.19))
    * anchor * motion * strength;
}
`;
