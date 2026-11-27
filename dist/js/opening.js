import { clamp, smooth } from './math.js';

export const OPENING_DURATION = 8;
export const OPENING_POINTS = 64;
export const OPENING_HISTORY = 1.04;
const PER_STRAND = OPENING_POINTS / 2;
const TIMES = [0, 1.5, 2.7, 3.65, 4.35, 4.9, 5.65, 6.3, 8];
const PATHS = [
  [[-.22,.19],[-.208,.187],[-.12,.105],[.025,.115],[-.095,.215],[-.155,.12],[-.04,.015],[.035,-.015],[.05,-.025]],
  [[.225,.11],[.208,.12],[.12,.225],[-.023,.13],[.095,.22],[.155,.12],[.04,.015],[-.035,-.015],[-.05,-.025]],
];
const clock = value => Number.isFinite(value) ? clamp(value, 0, OPENING_DURATION)
  : value === Infinity ? OPENING_DURATION : 0;

// Solve the small natural-cubic system once. The complete path has continuous
// velocity and acceleration; meeting is part of the same flight, not a stop
// followed by a newly drawn heart icon.
function spline(values) {
  const n = values.length, h = TIMES.slice(1).map((t, i) => t - TIMES[i]);
  const l = new Float64Array(n), mu = new Float64Array(n), z = new Float64Array(n);
  const second = new Float64Array(n);
  l[0] = 1;
  for (let i = 1; i < n - 1; i++) {
    const alpha = 3 * (values[i + 1] - values[i]) / h[i]
      - 3 * (values[i] - values[i - 1]) / h[i - 1];
    l[i] = 2 * (TIMES[i + 1] - TIMES[i - 1]) - h[i - 1] * mu[i - 1];
    mu[i] = h[i] / l[i];
    z[i] = (alpha - h[i - 1] * z[i - 1]) / l[i];
  }
  l[n - 1] = 1;
  const segments = new Array(n - 1);
  for (let i = n - 2; i >= 0; i--) {
    second[i] = z[i] - mu[i] * second[i + 1];
    segments[i] = [values[i], (values[i + 1] - values[i]) / h[i]
      - h[i] * (second[i + 1] + 2 * second[i]) / 3,
    second[i], (second[i + 1] - second[i]) / (3 * h[i])];
  }
  return segments;
}
const CURVES = PATHS.map(points => [spline(points.map(p => p[0])), spline(points.map(p => p[1]))]);
function pathAt(time, side, out) {
  const t = clock(time), curve = CURVES[side === 0 ? 0 : 1];
  let segment = 0;
  while (segment < TIMES.length - 2 && t > TIMES[segment + 1]) segment++;
  const d = t - TIMES[segment];
  for (let axis = 0; axis < 2; axis++) {
    const [a, b, c, e] = curve[axis][segment];
    out[axis] = a + d * (b + d * (c + d * e));
  }
  return out;
}

// Coordinates use (uv - .5) * vec2(aspect, 1), positive y upward.
// Opposing arcs suggest a meeting, but neither line ever outlines a full heart.
export function openingPath(time, side = 0) {
  return pathAt(time, side, [0, 0]);
}

function starBrightness(time, side) {
  const t = clock(time), responseTime = side === 0 ? .72 : 1.32;
  const responseOffset = (t - responseTime) / .42;
  const awaken = smooth(side === 0 ? .05 : .52, side === 0 ? .48 : 1.03, t);
  const response = Math.exp(-responseOffset * responseOffset);
  const travel = smooth(1.3, 2.4, t);
  const light = (.17 + .49 * response) * (1 - travel) + .62 * travel;
  return awaken * light * (1 - smooth(4.65, 5.85, t));
}

export function openingAt(time) {
  const t = clock(time);
  return {
    time: t,
    phase: t < 1.6 ? 'answer' : t < 3.65 ? 'approach' : t < 5.4 ? 'meeting' : t < 8 ? 'unfold' : 'complete',
    reveal: smooth(4.2, 8, t),
    identity: smooth(6.7, 8, t),
    caption: smooth(4.3, 4.85, t) * (1 - smooth(5.75, 6.5, t)),
    opacity: 1 - smooth(5.2, 6.5, t),
    halo: smooth(3.55, 4.25, t) * (1 - smooth(4.65, 5.65, t)),
    star0: { position: openingPath(t, 0), brightness: starBrightness(t, 0) },
    star1: { position: openingPath(t, 1), brightness: starBrightness(t, 1) },
    done: t >= OPENING_DURATION,
  };
}

// Recent physical history only. Old light disappears instead of being pinned
// to a complete shape and then translated downward as one rigid object.
export function fillOpeningTrail(time, target) {
  if (!(target instanceof Float32Array) || target.length < OPENING_POINTS * 4) {
    throw new RangeError(`Opening trails need a Float32Array with at least ${OPENING_POINTS * 4} values.`);
  }
  const t = clock(time), point = [0, 0];
  const tailPresence = smooth(1.35, 2.15, t), visible = 1 - smooth(5.2, 6.5, t);
  for (let side = 0; side < 2; side++) {
    for (let i = 0; i < PER_STRAND; i++) {
      const q = i / (PER_STRAND - 1), offset = (side * PER_STRAND + i) * 4;
      const sampleTime = Math.max(0, t - (1 - q) * OPENING_HISTORY);
      pathAt(sampleTime, side, point);
      let brightness = tailPresence * smooth(0, .17, q) * (.045 + .51 * q ** 1.65);
      if (i === PER_STRAND - 1) brightness = Math.max(brightness, starBrightness(t, side));
      target[offset] = point[0]; target[offset + 1] = point[1];
      target[offset + 2] = brightness * visible;
      target[offset + 3] = .74 + .20 * Math.sin(q * Math.PI) + .035 * Math.sin(sampleTime * 1.1 + side);
    }
  }
  return target;
}

// One existing composite pass. The bounded nearest-segment calculation only
// runs during the short opening; native fibres provide the waterfall and its
// real reflection as this light settles out.
export const OPENING_GLSL = `
uniform vec4 uOpeningTrail[${OPENING_POINTS}];
uniform float uOpeningTime, uOpeningAmount;
float openingSmooth(float a, float b, float t) {
  float p=clamp((t-a)/(b-a),0.,1.); return p*p*(3.-2.*p);
}
vec3 openingInk(vec2 p, float pixel) {
  float margin=pixel*12.;
  if(abs(p.x)>.27+margin || p.y<-.075-margin || p.y>.30+margin) return vec3(0.);
  vec3 light=vec3(0.);
  for(int side=0;side<2;side++){
    float nearest=1.e12, amplitude=0.;
    for(int i=0;i<${PER_STRAND - 1};i++){
      vec4 a=uOpeningTrail[side*${PER_STRAND}+i], b=uOpeningTrail[side*${PER_STRAND}+i+1];
      vec2 segment=b.xy-a.xy;
      float length2=dot(segment,segment);
      if(length2<.00000001) continue;
      float along=clamp(dot(p-a.xy,segment)/length2,0.,1.);
      vec2 delta=p-mix(a.xy,b.xy,along);
      float width=max(.35,mix(a.w,b.w,along))*pixel;
      float distance2=dot(delta,delta)/(width*width);
      if(distance2<nearest){ nearest=distance2; amplitude=mix(a.z,b.z,along); }
    }
    vec3 tint=side==0?vec3(.88,.88,.84):vec3(.73,.80,.91);
    float line=(exp(-nearest*.65)*.52+exp(-nearest*.055)*.092)*amplitude;
    vec4 head=uOpeningTrail[side*${PER_STRAND}+${PER_STRAND - 1}];
    vec2 h=(p-head.xy)/pixel;
    float radius2=dot(h,h);
    float headLife=1.-openingSmooth(4.65,5.85,uOpeningTime);
    float sparkle=(exp(-radius2/2.8)*.95+exp(-radius2/27.)*.13)*head.z*headLife;
    light+=tint*(line+sparkle);
  }
  return light;
}
vec3 openingLight(vec2 screen, float pixel) {
  if(uOpeningAmount<=.001 || uOpeningTime>=6.5) return vec3(0.);
  float meeting=openingSmooth(3.55,4.25,uOpeningTime)*(1.-openingSmooth(4.65,5.65,uOpeningTime));
  vec3 light=openingInk(screen,pixel);
  vec2 veil=(screen-vec2(0.,.12))/vec2(.15,.085);
  light+=vec3(.63,.68,.77)*exp(-dot(veil,veil))*meeting*.014;
  vec2 pool=(screen-vec2(0.,-.295))/vec2(.16,.023);
  light+=vec3(.58,.63,.72)*exp(-dot(pool,pool))*meeting*.009;
  return light*uOpeningAmount;
}
`;
