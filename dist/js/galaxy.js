// Low-chroma starlight and broad dust clouds inside the distant valley.
// Colour follows the original clouds, with silver light in the bright belt
// and restrained warm dust. The pausable clock never cycles through RGB hues.
export const GALAXY_GLSL = `
vec3 galaxyPalette(float x, float y, float time, float cloud) {
  float drift=cloud+.08*sin(x*.18+y*.12-time*.025);
  vec3 indigo=vec3(.18,.30,.61);
  vec3 violet=vec3(.42,.32,.60);
  vec3 color=mix(indigo,violet,smoothstep(.25,.8,drift)*.65);
  float belt=exp(-pow((y-9.+x*.3-.65*sin(x*.17-time*.035))/3.2,2.));
  vec3 silver=mix(vec3(.63,.75,.91),vec3(.86,.75,.66),smoothstep(-6.,7.,x)*.55);
  color=mix(color,silver,belt*(.25+.4*smoothstep(.35,.8,cloud)));
  float dust=exp(-pow((x-3.8)/4.8,2.))*smoothstep(.5,.83,cloud);
  return mix(color,vec3(.64,.40,.48),dust*.20);
}
`;
