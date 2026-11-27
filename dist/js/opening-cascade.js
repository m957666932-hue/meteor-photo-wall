const clamp = x => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// Light travels down the real fibres. Each strand has its own arrival time,
// acceleration and luminous wake; the final curtain is never moved as a card.
export function openingCascadeAt(x, y, seed, time, width = 18, height = 15, layer = 0) {
  const radial = Math.min(1, Math.abs(x) / Math.max(.01, width * .5));
  const fold = Math.sin(x * .52 + .7);
  const delay = 4.05 + radial * .68 + fold * fold * .38 + seed * .12 + Math.max(0, -layer) * .06;
  const age = Math.max(0, time - delay);
  const velocity = 1.6 + seed * 1.3, acceleration = 3.8 + seed;
  const front = velocity * age + acceleration * age * age;
  const distance = height - y;
  const arrival = smooth(distance - .45, distance + .9, front) * smooth(0, .18, age);
  const trailing = Math.max(0, front - distance);
  const wake = Math.exp(-trailing / (3.3 + seed * 2.4));
  const formation = .1 + .9 * smooth(5.4, 7.9, time);
  const settle = smooth(7.5, 8, time);
  const visibility = arrival * (formation + (1 - formation) * wake * .64);
  const headOffset = (front - distance) / (.35 + seed * .22);
  const head = Math.exp(-headOffset * headOffset) * (.12 + .88 * seed ** 4)
    * smooth(0, .12, age) * (1 - smooth(7.25, 7.95, time));
  const contactAge = (Math.sqrt(velocity * velocity + 4 * acceleration * (height - 1.05)) - velocity) / (2 * acceleration);
  const impactAge = time - delay - contactAge;
  const impact = smooth(0, .14, impactAge) * Math.exp(-Math.max(0, impactAge) / .52)
    * (1 - smooth(.9, 1.4, impactAge)) * (1 - smooth(7.35, 8, time));
  return { delay, age, front, y: height - front,
    velocity: velocity + 2 * acceleration * age,
    visibility: visibility + (1 - visibility) * settle, head, wake: wake * arrival,
    formation, settle, impact, impactAge, contactTime: delay + contactAge };
}

export const OPENING_CASCADE_GLSL = `
// A single soft contact flash follows each strand's physical arrival at the
// floor bend. It has no periodic reset and dissolves before the opening ends.
vec2 openingLanding(float x, float seed, float time, float width, float height, float layer) {
  float radial=min(1.,abs(x)/max(.01,width*.5));
  float fold=sin(x*.52+.7);
  float delay=4.05+radial*.68+fold*fold*.38+seed*.12+max(0.,-layer)*.06;
  float velocity=1.6+seed*1.3, acceleration=3.8+seed;
  float contactAge=(sqrt(velocity*velocity+4.*acceleration*(height-1.05))-velocity)/(2.*acceleration);
  float age=time-delay-contactAge;
  float light=ss(0.,.14,age)*exp(-max(0.,age)/.52)
    *(1.-ss(.9,1.4,age))*(1.-ss(7.35,8.,time));
  return vec2(light,max(0.,age));
}
vec3 openingCascade(vec2 point, float seed, float time, float width, float height, float layer) {
  float radial=min(1.,abs(point.x)/max(.01,width*.5));
  float fold=sin(point.x*.52+.7);
  float delay=4.05+radial*.68+fold*fold*.38+seed*.12+max(0.,-layer)*.06;
  float age=max(0.,time-delay);
  float front=(1.6+seed*1.3)*age+(3.8+seed)*age*age;
  float distance=height-point.y;
  float arrival=ss(distance-.45,distance+.9,front)*ss(0.,.18,age);
  float wake=exp(-max(0.,front-distance)/(3.3+seed*2.4));
  float formation=.1+.9*ss(5.4,7.9,time);
  float visibility=arrival*(formation+(1.-formation)*wake*.64);
  visibility=mix(visibility,1.,ss(7.5,8.,time));
  float offset=(front-distance)/(.35+seed*.22);
  float head=exp(-offset*offset)*(.12+.88*seed*seed*seed*seed)
    *ss(0.,.12,age)*(1.-ss(7.25,7.95,time));
  return vec3(visibility,head,wake*arrival);
}
`;
