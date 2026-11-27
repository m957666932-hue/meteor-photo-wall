const PERIOD = 6;
const FIRST_START = -0.18;
const fract = value => value - Math.floor(value);
const clamp = value => Math.min(1, Math.max(0, value));
const smooth = (low, high, value) => {
  const t = clamp((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};

// Event choices stay fixed for a complete flight. GLSL uses the same hash.
function meteorHash(value) {
  const p = fract(value * 0.1031);
  return fract(p * (p + 33.33) * (p + p));
}

export function meteorAt(time) {
  const cycle = Math.floor((time - FIRST_START) / PERIOD);
  const startTime = cycle * PERIOD + FIRST_START;
  const age = time - startTime;
  let start, end, flightDuration, wakeDuration;
  if (cycle === 0) {
    start = [-12, 38]; end = [12, 25]; flightDuration = 1.15; wakeDuration = 3;
  } else {
    const direction = meteorHash(cycle * 5 + 0.7) > 0.5 ? 1 : -1;
    start = [-14 + 24 * meteorHash(cycle * 5 + 1.1), 28 + 14 * meteorHash(cycle * 5 + 2.3)];
    end = [start[0] + direction * (19 + 9 * meteorHash(cycle * 5 + 3.7)),
      start[1] - 10 - 6 * meteorHash(cycle * 5 + 4.9)];
    flightDuration = 1.05 + 0.35 * meteorHash(cycle * 5 + 5.3);
    wakeDuration = 2.7 + 0.5 * meteorHash(cycle * 5 + 6.1);
  }
  const duration = flightDuration + wakeDuration;
  const progress = clamp(age / flightDuration);
  const headIntensity = smooth(0, 0.06, age) * (1 - smooth(0.72, 1, progress));
  const wakeIntensity = 0.3 * smooth(0, 0.12, age) * (1 - smooth(flightDuration * 0.65, duration, age));
  const intensity = Math.max(headIntensity, wakeIntensity);
  const head = start.map((value, i) => value + (end[i] - value) * progress);
  const distance = Math.hypot(end[0] - start[0], end[1] - start[1]);
  const active = age > 0 && age < duration && intensity > 0;
  return { cycle, period: PERIOD, startTime, age, duration, flightDuration, wakeDuration,
    progress, intensity, headIntensity, wakeIntensity, active,
    stage: !active ? 'quiet' : age < flightDuration ? 'flight' : 'wake',
    start, end, head, tailLength: Math.min(10, distance * progress) };
}

// Fine fixed stars and analytical meteor wakes share the existing composite
// pass and pausable clock. Nothing accumulates in a framebuffer or texture.
export const COSMOS_GLSL = `
float cosmosHash(vec2 p) {
  vec3 q=fract(vec3(p.xyx)*.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float meteorHash(float value) {
  float p=fract(value*.1031);
  return fract(p*(p+33.33)*(p+p));
}
vec3 cosmosStars(vec2 world, float worldPerCssPixel, float time, float seed, vec3 skyMap) {
  bool distant=seed>50.;
  float cellSize=distant?.95:2.6;
  float pixel=max(worldPerCssPixel,.00001);
  float aa=max(.45,.5*max(length(dFdx(world)),length(dFdy(world)))/pixel);
  vec2 grid=world/cellSize, cell=floor(grid);
  vec2 key=cell+vec2(seed*19.7,seed*7.3);
  // Both depth layers share one celestial distribution, projected onto the
  // stardust plane. Individual stars still occupy independent fixed cells.
  vec2 region=skyMap.xy+(cell+.5)*cellSize*skyMap.z;
  float beltCoordinate=(region.y-28.-region.x*.32-1.2*sin(region.x*.09))/2.6;
  float belt=exp(-beltCoordinate*beltCoordinate);
  float cluster=.5+.25*sin(region.x*.4+region.y*.31)+.25*sin(region.y*.57-region.x*.23);
  float density=(distant?.16:.24)+belt*(.40+.16*cluster)+.10*cluster;
  if(cosmosHash(key)>density) return vec3(0.);
  vec2 center=.18+.64*vec2(cosmosHash(key+vec2(11.3,7.7)),cosmosHash(key+vec2(3.1,29.2)));
  vec2 offset=(fract(grid)-center)*cellSize/pixel;
  float r=length(offset);
  float character=cosmosHash(key+vec2(41.1,13.7));
  float radius=distant?(.28+.32*character):(.38+.59*character);
  float rare=smoothstep(.975,.998,character);
  radius+=rare*(distant?.1:.45);
  float core=exp(-pow(r/max(radius,.3),2.))*(1.-smoothstep(radius*.65,radius+aa,r));
  // Halos end before the nearest possible cell edge, with a smooth cutoff.
  float haloRadius=min(radius*4.,cellSize*.16/pixel);
  float halo=exp(-r/max(radius,.3)*1.25)*(1.-smoothstep(haloRadius*.6,haloRadius,r));
  float phase=cosmosHash(key+vec2(53.2,31.8))*6.28318530718;
  float twinkle=.9+(.06+.04*character)*sin(time*(.3+.48*character)+phase);
  float brightness=(distant?.14:.18)+.42*pow(character,3.)+rare*.32;
  vec3 color=mix(vec3(.74,.84,1.),vec3(1.,.93,.83),cosmosHash(key+vec2(61.8,5.4)));
  return color*(core+halo*(.08+rare*.08))*brightness*twinkle;
}
vec3 meteorLight(vec2 world, float worldPerCssPixel, float time) {
  float cycle=floor((time-(${FIRST_START.toFixed(2)}))/${PERIOD.toFixed(1)});
  float age=time-cycle*${PERIOD.toFixed(1)}-(${FIRST_START.toFixed(2)});
  vec2 start, end;
  float flightDuration, wakeDuration;
  if(abs(cycle)<.5){
    start=vec2(-12.,38.); end=vec2(12.,25.); flightDuration=1.15; wakeDuration=3.;
  }else{
    float direction=meteorHash(cycle*5.+.7)>.5?1.:-1.;
    start=vec2(-14.+24.*meteorHash(cycle*5.+1.1),28.+14.*meteorHash(cycle*5.+2.3));
    end=start+vec2(direction*(19.+9.*meteorHash(cycle*5.+3.7)),-10.-6.*meteorHash(cycle*5.+4.9));
    flightDuration=1.05+.35*meteorHash(cycle*5.+5.3);
    wakeDuration=2.7+.5*meteorHash(cycle*5.+6.1);
  }
  if(age<=0. || age>=flightDuration+wakeDuration) return vec3(0.);
  vec2 flight=end-start;
  float distance=length(flight);
  vec2 direction=flight/distance;
  float progress=clamp(age/flightDuration,0.,1.);
  float pixel=max(worldPerCssPixel,.00001);
  vec2 fromStart=world-start;
  float along=dot(fromStart,direction);
  float across=(fromStart.x*direction.y-fromStart.y*direction.x)/pixel;
  // Each point fades according to when the head passed it. A quick head leaves
  // an older, dimmer, softly dispersing wake rather than towing a rigid line.
  float passed=clamp(along/distance,0.,1.)*flightDuration;
  float wakeAge=max(age-passed,0.);
  float deposited=smoothstep(0.,.045,age-passed);
  float life=1.-smoothstep(wakeDuration*.65,wakeDuration,wakeAge);
  float width=.48+.32*smoothstep(0.,wakeDuration,wakeAge);
  float trailCross=across/width;
  float trail=exp(-trailCross*trailCross)
    *(exp(-wakeAge/.14)*.65+exp(-wakeAge/1.25)*.2)*deposited*life;
  float edge=smoothstep(0.,distance*.08,along)*(1.-smoothstep(distance*.94,distance,along));
  trail*=edge;
  vec2 delta=world-mix(start,end,progress);
  float axial=dot(delta,direction)/pixel;
  vec2 headOffset=vec2(axial/1.7,across/.7);
  float head=exp(-dot(headOffset,headOffset));
  float halo=exp(-length(delta)/pixel*1.1);
  float headLife=smoothstep(0.,.06,age)*(1.-smoothstep(.72,1.,progress));
  return vec3(1.,.96,.89)*(head*.92+halo*.045)*headLife
    +mix(vec3(.61,.73,.93),vec3(.84,.88,1.),exp(-wakeAge/.2))*trail;
}
`;
