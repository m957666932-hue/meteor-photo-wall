// A broken, narrow band of distant stardust leaves the curtain's negative space
// clear. No broad positive cloud layer fills the gaps between the fibres.
export const ATMOSPHERE_GLSL = `
float mistGaussian(float x) { return exp(-x*x); }
float mistHash(vec2 p) {
  vec3 q=fract(vec3(p.xyx)*.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float mistNoise(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(mistHash(i),mistHash(i+vec2(1.,0.)),f.x),
    mix(mistHash(i+vec2(0.,1.)),mistHash(i+vec2(1.,1.)),f.x),f.y);
}
vec3 atmosphereLight(vec2 world, float time, float pulse) {
  float slow=time*.002;
  vec2 p=world;
  vec2 cloud=vec2(p.x*.21+slow*.1,p.y*.38);
  float broad=mistNoise(cloud);
  float middle=mistNoise(cloud*2.07+vec2(9.2,3.7));
  float fine=mistNoise(cloud*4.13+vec2(23.1,17.6));
  // The main distribution climbs out of frame on the left/top, rather than
  // forming a horizontal veil across the full-height waterfall.
  float beltY=28.+p.x*.32+1.2*sin(p.x*.09);
  float across=p.y-beltY-(broad-.5)*1.2;
  float envelope=mistGaussian(across/(1.25+middle*.85))
    *mistGaussian((p.x+13.)/31.);
  float islands=smoothstep(.42,.72,broad*.6+middle*.4);
  float lane=mistGaussian((across-.3-(middle-.5)*.7)/.25);
  float grain=.35+.65*fine;
  float light=envelope*islands*grain*(1.-lane*.82)*.12;
  vec3 tint=mix(vec3(.39,.49,.66),vec3(.46,.42,.58),.18+middle*.14);
  vec3 stardust=tint*light;
  stardust+=vec3(.65,.68,.74)*envelope*islands*smoothstep(.64,.90,fine)*.035;
  return stardust*smoothstep(14.,19.,world.y)*(.95+.05*pulse);
}
`;
