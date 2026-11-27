import { LAYER } from './photos.js';
import { SURFACE_GLSL } from './surface.js';
import { AURORA_GLSL } from './aurora.js';
import { HEART_GLOW_GLSL } from './heart-glow.js';
import { DUET_GLSL } from './duet.js';
import { VALLEY_GLSL } from './valley.js';
import { GALAXY_GLSL } from './galaxy.js';
import { ATMOSPHERE_GLSL } from './atmosphere.js';
import { COSMOS_GLSL } from './cosmos.js';
import { OPENING_GLSL } from './opening.js';
import { OPENING_CASCADE_GLSL } from './opening-cascade.js';
export const IDLE = 3;

const COMMON = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray;
uniform highp sampler2D uFibS, uFibD, uBounds;
uniform float uCW, uCH, uYB, uTime, uMotion, uHeart, uHeartTime, uVolume, uMonument, uTide, uPixelRatio, uCouple, uValley;
uniform vec4 uPluck;      // line, age, amplitude, -
uniform vec4 uHover;      // line, amount, touched height, age on the pausable clock
ivec2 at(int i){ return ivec2(i & 1023, i >> 10); }
float ss(float a, float b, float x){ float t=clamp((x-a)/(b-a),0.,1.); return t*t*(3.-2.*t); }
// Sideways motion of a fibre at height y: wind, the hand that parts it, and a pluck.
// uMotion keeps every movement roughly the same size on screen at any zoom.
float disp(float x0, float y, float idx, vec4 dy, float top){
  float hang=clamp((top-y)/top,0.,1.);
  float anchor=ss(0.,.18,hang);
  float wind=(sin(uTime*.55+x0*.9+y*.21)*.035+sin(uTime*.31-x0*.37+y*.07)*.05)*hang*uMotion;
  if(abs(idx-uHover.x)<.5) wind*=1.-uHover.y;          // the thread under the hand holds still
  float d=(y-dy.y)/uMotion;
  float push=dy.x*exp(-d*d/(d>0.?3.:10.));
  float pl=0.;
  if(abs(idx-uPluck.x)<.5){
    float dist=(top-y)/uMotion, front=uPluck.y*10.;
    pl=uPluck.z*exp(-uPluck.y*1.4)*sin(dist*2.2-uPluck.y*14.)*ss(front+.1,front-2.5,dist);
  }
  return (wind+push+pl)*anchor;
}
`;

const NOISE = `
float hs(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hs(i),hs(i+vec2(1,0)),f.x),mix(hs(i+vec2(0,1)),hs(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int k=0;k<4;k++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=.5; } return s; }
uint pcg(uint v){ uint s=v*747796405u+2891336453u; uint w=((s>>((s>>28u)+4u))^s)*277803737u; return (w>>22u)^w; }
float h2(int a, int b){ return float(pcg(uint(a)*1664525u^pcg(uint(b)+1013904223u)))/4294967295.; }
`;

export const FIBRE_VS = COMMON + NOISE + SURFACE_GLSL + HEART_GLOW_GLSL + `
layout(location=0) in vec2 aV;           // x: position along the fibre, y: side
uniform highp sampler2D uStory;
uniform vec3 uCam; uniform float uF, uAspect, uHpx, uMinPx, uMirror, uSpacing;
uniform vec2 uSelect;                    // line, amount
uniform float uIdleL[${IDLE}], uIdleA[${IDLE}];
out float vU, vY, vX0, vSeed, vFlare, vSide, vHalfPx, vQuadPx, vNorm, vCl, vCl2, vSpacePx, vPpu, vXw;
flat out int vId; flat out float vN, vPhase, vHov, vSel, vFlowT, vTop, vBottom, vHeartTop, vHeartSide, vLayer; flat out vec3 vCol;
void main(){
  int i=gl_InstanceID;
  float fi=float(i);
  vec4 s=texelFetch(uFibS,at(i),0), dy=texelFetch(uFibD,at(i),0), st=texelFetch(uStory,at(i*3),0);
  vec3 bounds=texelFetch(uBounds,at(i),0).xyz;
  float top=uCH;
  const float UV=.86;
  float u=aV.x, flare=0.;
  vec3 p;
  if(u<UV){ p=vec3(s.x, top-(top-uYB)*(u/UV), 0.); }
  else {
    flare=(u-UV)/(1.-UV);
    float ang=flare*1.5707963, R=.5+s.y*.8+s.w*.55;
    p=vec3(s.x+(s.x/uCW)*flare*flare*2.4+(s.w-.5)*flare*flare*.6, uYB*(1.-sin(ang)), R*(1.-cos(ang)));
  }
  float softFlare=mix(flare,ss(0.,1.,flare),uMonument);
  p.x+=disp(s.x,p.y,fi,dy,top)*(1.-softFlare*.7);
  p.x+=silkOffset(s.x,p.y,top,uHeartTime,uMotion,uVolume)*(1.-softFlare*.8);
  float surfaceZ=surfaceDepth(s.x,s.y,uCW,uHeartTime,uCam.z,uVolume,uMonument,uValley);
  // The monumental curtain keeps each layer's depth through its floor bend.
  // Pulling every layer back to z=0 here made the lower metre kink sharply and
  // land in a single bright row. Older comparisons retain their original bend.
  float nearScale=min(1.,uCam.z/9.); nearScale*=nearScale;
  p.z*=mix(1.,nearScale,uVolume);
  p.z+=surfaceZ*mix((1.-flare)*(1.-flare),1.,uMonument);
  float y=p.y;
  if(uMirror>.5) p.y=-p.y;
  float depth=uCam.z-p.z;
  float ppu=uF*uHpx*.5/max(depth,1e-4);
  float spacing=uSpacing*ppu;                         // px between neighbouring threads

  // How much this thread is being looked at: pointed to, glimmering by itself, or chosen.
  float hov=abs(fi-uHover.x)<.5?uHover.y:0.;
  for(int k=0;k<${IDLE};k++) if(abs(fi-uIdleL[k])<.5){ float a=uIdleA[k]; hov=max(hov,ss(0.,.7,a)*ss(3.2,1.8,a)*.85); }
  vHov=hov;
  vSel=abs(fi-uSelect.x)<.5?1.:0.;

  // Threads widen with zoom until each is exactly as wide as its photographs.
  float frac=mix(.14,.8,ss(2.,24.,spacing));
  float halfPx=max(uMinPx*.5,frac*spacing*.5)+hov*.75*(1.-ss(3.,12.,spacing));
  vLayer=surfaceLayer(s.y)*uVolume;
  float distant=max(-vLayer,0.)*(1.-ss(6.,40.,spacing));
  float quadPx=halfPx+1.+distant*.65;
  // Give the pre-photo light trails enough support outside the hairline. This
  // widens only their raster support, not the fibre or its picking geometry.
  float early=uHeart*heartStage(spacing*.8/uPixelRatio);
  float eligible=fract(s.y*37.13)<.055?1.:0.;
  if(early*eligible>.001 && flare==0.)
    quadPx=max(quadPx,(heartFall(s.y,uHeartTime).w*1.05+2.)*uPixelRatio);
  float off=aV.y*quadPx/ppu;
  p.x+=off;
  gl_Position=vec4((p.x-uCam.x)*uF/uAspect,(p.y-uCam.y)*uF,0.,depth);
  vNorm=clamp(spacing,.07,1.)*(1.+.7*ss(1.5,12.,spacing))*ss(.0,.02,depth/max(uCam.z,1e-4));
  // Light clouds drifting through the curtain, evaluated per vertex and interpolated.
  vCl=fbm(vec2(s.x*.19+uTime*.012, y*.13-uTime*.028));
  vCl2=fbm(vec2(s.x*.85-uTime*.02, y*.42+uTime*.035)+3.7);
  vU=u; vY=y; vX0=s.x; vSeed=s.y; vFlare=flare; vSide=aV.y; vHalfPx=halfPx; vQuadPx=quadPx;
  vSpacePx=spacing; vPpu=ppu; vXw=off; vId=i; vN=st.x; vCol=st.yzw; vPhase=dy.z; vFlowT=dy.w;
  vTop=top; vBottom=bounds.y; vHeartTop=bounds.x; vHeartSide=bounds.z;
}`;

export const FIBRE_FS = COMMON + NOISE + AURORA_GLSL + HEART_GLOW_GLSL + DUET_GLSL + VALLEY_GLSL + GALAXY_GLSL + OPENING_CASCADE_GLSL + `
uniform sampler2DArray uArr;
uniform highp sampler2D uStory, uLayers;
uniform float uGain, uMirror, uIntro, uW, uS, uDim, uOpeningReveal;
uniform float uOpeningCascade, uOpeningCascadeTime;
uniform vec2 uSelect;
in float vU, vY, vX0, vSeed, vFlare, vSide, vHalfPx, vQuadPx, vNorm, vCl, vCl2, vSpacePx, vPpu, vXw;
flat in int vId; flat in float vN, vPhase, vHov, vSel, vFlowT, vTop, vBottom, vHeartTop, vHeartSide, vLayer; flat in vec3 vCol;
out vec4 o;
float storyLayer(int line, int chapter){
  vec4 layers=texelFetch(uStory,at(line*3+1+chapter/4),0);
  int cc=chapter-(chapter/4)*4;
  return cc==0?layers.x:cc==1?layers.y:cc==2?layers.z:layers.w;
}
void main(){
  float dist=abs(vSide)*vQuadPx;
  float distant=max(-vLayer,0.)*(1.-ss(6.,40.,vSpacePx));
  float edge=.5+distant*.65;
  float cov=clamp((vHalfPx+edge-dist)/(2.*edge),0.,1.)*min(1.,vHalfPx*2.);
  float cssPpu=vPpu/uPixelRatio, photoPx=uW*cssPpu;
  float early=uHeart*heartStage(photoPx);
  float eligible=fract(vSeed*37.13)<.055?1.:0.;
  if(cov<=0. && early*eligible<=.001) discard;
  float y=vY, cl=vCl, cl2=vCl2;

  // The curtain: mostly blue, drifting into lavender where the light clouds gather.
  vec3 blue=vec3(.2,.32,.95), violet=vec3(.5,.38,.98), ice=vec3(.66,.84,1.);
  vec3 col=mix(blue,violet,ss(.5,.78,cl));
  float I=.38+.8*ss(.25,.85,cl)+.3*cl2;
  float pleat=.62+.38*(.55+.3*cos(vX0*2.7+.8)+.15*cos(vX0*6.3+2.1));
  I*=(.3+1.35*vSeed*vSeed)*pleat;
  float silkLight=.5+.5*sin(vX0*.62-y*.12-uHeartTime*.21);
  I*=mix(1.,.8+.32*silkLight,uVolume);
  I*=1.+mix(1.4,.15,uHeart)*exp(-(vTop-y)*3.2);
  I*=1.+vFlare*mix(1.3,.12+.25*vSeed,uMonument); col=mix(col,ice,vFlare*.45);
  // Water: short bright specks and fine glitter sliding down each fibre.
  float q=(y+vFlowT*(.8+vSeed*.5))*5.5;
  float f=fract(q);
  float speck=step(.972,h2(vId,int(floor(q))))*ss(0.,.12,f)*ss(.6,.15,f);
  float q2=(y+vFlowT*(1.1+vSeed*.3))*21.;
  float glit=step(.93,h2(vId+7919,int(floor(q2))))*ss(.5,0.,abs(fract(q2)-.5));
  float calm=1.-ss(10.,60.,vSpacePx);                 // specks would be metres long up close
  vec3 c=(col*I+ice*(speck*3.2+glit*.8)*(.3+cl)*calm)*vNorm*uGain;
  c+=ice*ss(.97,1.,vU)*2.6*vNorm*uGain*(1.-uMonument);
  // The broad ridge is continuous across the original threads. A slower swell
  // gathers into it and travels to the floor; only far views receive this light.
  float scenic=uMonument*(1.-ss(4.,24.,vSpacePx));
  vec3 unlit=c;
  vec2 aurora=auroraField(vX0,y,uCH,uHeartTime,uTide);
  float ridge=aurora.x*(.65+.35*cl2), wave=aurora.y;
  c*=mix(1.,.28+1.9*ridge+1.35*wave,scenic);
  vec3 luminous=mix(vec3(.18,.37,1.),vec3(.72,.9,1.),clamp(ridge*.9+wave*.65,0.,.95));
  c=mix(c,c*luminous/vec3(.34,.43,.97),scenic*.65);
  if(uCouple>.5 && uValley<.5){
    vec3 pair=duetField(vX0,y,uCH,uHeartTime);
    float gather=max(pair.x,pair.y);
    vec3 tint=duetPalette(pair);
    float brightness=dot(unlit,vec3(.2126,.7152,.0722));
    float cloud=.68+.32*cl2;
    float glow=.3+1.85*gather*cloud+wave*(.6+.85*gather)+pair.z*.3;
    vec3 shared=brightness*tint/max(dot(tint,vec3(.2126,.7152,.0722)),.1)*glow;
    c=mix(c,shared,scenic);
  }
  if(uValley>.5){
    // Broad silver cloud light emerges from indigo shadows. The sparse glints
    // keep their starlight colour instead of turning whole wings neon.
    vec3 tint=galaxyPalette(vX0,y,uHeartTime,cl);
    float wings=ss(2.8,8.6,abs(vX0));
    float inward=.5+.5*sin(abs(vX0)*.7+y*.13+uHeartTime*.32);
    float lane=ss(.35,.78,cl)*(.65+.35*cl2);
    float belt=exp(-pow((y-uCH*.6+vX0*.3-.65*sin(vX0*.17-uHeartTime*.035))/2.6,2.));
    float brightness=dot(unlit,vec3(.2126,.7152,.0722));
    vec3 field=brightness*tint/max(dot(tint,vec3(.2126,.7152,.0722)),.1)
      *(.32+.12*wings+.62*lane+.28*belt+.3*wave+.07*inward*wings);
    field*=1.+.12*belt+.06*lane;
    vec3 starlight=mix(vec3(.73,.82,1.),vec3(1.,.9,.77),vSeed);
    field+=starlight*(speck*1.08+glit*.36)*cl*calm*vNorm*uGain;
    c=mix(c,field,scenic);
  }
  // A few fibres remain visible farther along the floor than others. Their
  // soft endings avoid a ruler-straight white rim across the whole curtain.
  float tailEnd=.58+.36*vSeed;
  float tailFade=1.-ss(tailEnd-.3,tailEnd,vFlare);
  c*=mix(1.,tailFade,uMonument);

  // The stream: this thread's story, one photograph after another, flowing down.
  float reveal=max(ss(2.,10.,vSpacePx),vHov)*mix(1.,photoStage(photoPx),uHeart);
  if(reveal>.002 && vFlare<=0.){
    float sc=(vTop-y)-vPhase;
    float slot=floor(sc/uS), local=sc-slot*uS;
    int n=max(int(vN+.5),1);
    int ch=int(mod(slot,float(n)));
    float layer=storyLayer(vId,ch);
    float aspect=texelFetch(uLayers,ivec2(int(layer),0),0).x;
    float h=uW/aspect;
    float vp=(local-(uS-h)*.5)/h, up=.5+vXw/uW;
    float slotPx=uS*vPpu;
    float detail=ss(1.2,5.,slotPx);
    vec3 st=vCol*(.5+.35*cl);
    float inside=0., core=1.;
    if(detail>.001){
      float lod=log2(max(1.,${LAYER}./(min(uW,h)*vPpu)));
      vec3 img=textureLod(uArr,vec3(clamp(up,0.,1.),clamp(vp,0.,1.),layer),lod).rgb;
      float e=1./max(h*vPpu,1.);
      inside=ss(0.,e,vp)*ss(1.,1.-e,vp)*ss(uYB,uYB+3.*uS,y)*ss(vTop,vTop-2.*uS,y);
      // Between moments only the thread itself remains, a hairline in its story's colour.
      core=clamp(1.2-abs(vXw)*vPpu,0.,1.);
      vec3 thread=vCol*(.3+.25*cl+.5*vHov)*core;
      st=mix(st,mix(thread,img,inside),detail);
    }
    st*=1.+vHov*.25*(1.-detail);
    // The curtain's own light keeps running along the thread between the pictures.
    c=mix(c,st*cov,reveal)+c*core*(1.-inside)*reveal*.75;
  }

  // A soft illumination inside the complete curtain, not a cut-out silhouette.
  // Reuse the original drifting light clouds to break up the feathered boundary.
  // The same fibres continue through the light field and onto the floor.
  if(uHeart>.5){
    float eddy=(cl-.5)*1.3+(cl2-.5)*.55;
    float feather=.85+.5*cl2;
    float upper=ss(vHeartTop+feather*.7,vHeartTop-feather,y+eddy);
    float lower=ss(vBottom-feather*1.7,vBottom+feather*.9,y+eddy*.7);
    float body=upper*lower*vHeartSide;
    float breath=.62+.38*(.5+.5*sin(uHeartTime*.23));
    float woven=.65+.35*ss(.08,.9,vSeed);
    float shapeGain=(.17+body*(.42+.12*cl)*breath)*woven;
    // The heart becomes a subtle woven field behind the dominant diagonal light.
    shapeGain=mix(shapeGain,(.4+.08*body*breath)*woven,uMonument);
    // Fade the rectangular suspension and side margins gradually into black.
    float sky=ss(uCH,uCH-1.8,y);
    float sides=ss(uCW*.5,uCW*.5-1.2,abs(vX0));
    // Auto-glimmers keep the field's soft edges; only the hand and close-up
    // photographs recover full brightness, so idle lines never form hard bars.
    float close=ss(10.,60.,vSpacePx);
    float hand=abs(float(vId)-uHover.x)<.5?uHover.y:0.;
    shapeGain=mix(shapeGain,1.,max(close,hand));
    shapeGain*=mix(sky*sides,1.,close);
    c*=shapeGain;
  }
  // Receding threads retain a softer, dimmer blue; a few near fibres catch
  // crisp cold highlights. Photos and the hand regain full clarity up close.
  float layerGain=vLayer<-.5?.48:vLayer>.5?1.12:.94;
  float hand=abs(float(vId)-uHover.x)<.5?uHover.y:0.;
  float clarity=max(ss(6.,40.,vSpacePx),hand);
  c*=mix(1.,layerGain,uVolume*(1.-clarity));
  if(uValley>.5){
    float echo=exp(-pow(((uHover.z-y)/uMotion-uHover.w*5.)/.65,2.))*exp(-uHover.w*1.2);
    c+=vec3(.82,.85,1.)*echo*hand*(1.-photoStage(photoPx))*.35*vNorm*uGain;
    vec3 heart=valleyHeart(vec2(vX0,y),uHeartTime);
    float far=1.-ss(.8,2.4,photoPx);
    float layer=vLayer<-.5?.2:vLayer>.5?.35:1.;
    vec3 warmth=mix(vec3(.61,.69,.83),vec3(.84,.72,.72),ss(-5.,5.,vX0));
    warmth=mix(warmth,vec3(.9,.84,.75),.18);
    float woven=.27+.73*vSeed*vSeed;
    float cloud=.5+.5*ss(.2,.8,cl);
    float light=(heart.x*(.46+.24*cl2)*cloud+heart.y*.025)*heart.z;
    c+=warmth*light*far*layer*woven*vNorm*uGain;
    // Fine glints stay attached to the lower bends of the original threads.
    float foot=(y-.8)/.7;
    float lower=exp(-foot*foot)*(1.-ss(.2,.85,vFlare));
    vec3 glimmer=mix(vec3(.66,.80,1.),vec3(1.,.86,.72),vSeed);
    c+=glimmer*(glit*.18+speck*.24)*lower*far*layer*vNorm*uGain;
  }
  // Just after the distant curtain, before photographs resolve: hollow hearts
  // made of light fall along selected threads, leaving a short upward wake.
  // They disappear as the photographs become readable, rather than sitting
  // between the frames as decorative icons.
  if(cov<=0.) c=vec3(0.);
  if(early*eligible>.001 && vFlare<=0.){
    vec4 fall=heartFall(vSeed,uHeartTime);
    float q=(vTop-y)*cssPpu+fall.z;
    float down=q-floor(q/fall.x+.5)*fall.x;
    float x=vXw*cssPpu, size=fall.w;
    vec2 hp=vec2(x,-down)/size+vec2(0.,.551776695);
    float d=heartDistance(hp), aa=max(fwidth(d),.65/size);
    float rim=1.-ss(aa*.6,aa*1.6,abs(d));
    float halo=exp(-abs(d)*8.)*(1.-ss(.22,.38,abs(d)));
    float up=-down;
    float tail=exp(-pow(x/(size*.13),2.))*exp(-max(up,0.)/(size*1.5))
      *ss(size*.25,size*.6,up)*(1.-ss(size*2.6,size*3.8,up));
    vec3 hue=mix(vec3(.5,.65,1.),vec3(.83,.7,1.),vSeed);
    vec3 light=hue*(rim*.72+halo*.24+tail*.34)+vec3(.8,.94,1.)*rim*.22;
    float bounds=ss(uYB,uYB+.5,y)*ss(vTop,vTop-.5,y);
    c+=light*early*bounds*(.82+.18*sin(uHeartTime*1.6+vSeed*17.));
  }
  float front=uIntro*8.5-1.;
  float entrance=ss(front,front-3.,uCH-y)
    *ss(uOpeningReveal*1.25,uOpeningReveal*1.25-.22,abs(vX0)/(uCW*.5));
  if(uOpeningCascade>.001){
    vec3 cascade=openingCascade(vec2(vX0,y),vSeed,uOpeningCascadeTime,uCW,uCH,vLayer);
    c*=mix(entrance,cascade.x,uOpeningCascade);
    // A narrow leading glint and a fading wake belong to each existing fibre.
    // Both pass through the original reflection and bloom with the curtain.
    c*=1.+uOpeningCascade*(cascade.y*.95+cascade.z*.18);
    float far=1.-ss(.8,2.4,photoPx);
    float layer=mix(1.,.52,max(-vLayer,0.));
    vec3 tip=mix(vec3(.67,.81,1.),vec3(.96,.82,.73),vSeed*.42);
    float ending=mix(1.,tailFade,uMonument);
    vec2 contact=openingLanding(vX0,vSeed,uOpeningCascadeTime,uCW,uCH,vLayer);
    float root=(y-uYB)/.43;
    float rootGlow=exp(-root*root)*(1.-ss(.15,.8,vFlare));
    float rare=ss(.93,.995,fract(vSeed*91.7));
    c+=tip*(cascade.y*(.42+.8*rare)+contact.x*rootGlow*(.08+.22*vSeed*vSeed))
      *vNorm*uGain*cov*uOpeningCascade*far*layer*ending;
  } else c*=entrance;
  c*=vHov>.01?1.:1.-uDim;
  c*=mix(1.-uSelect.y,1.+uSelect.y*1.2,vSel);
  if(uMirror>.5) c*=exp(-y*mix(.3,.19,uValley))*(.55+.45*cl2);
  o=vec4(c,0.);
}`;

export const FLOOR_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aC;
uniform vec3 uCam; uniform float uF, uAspect, uCW, uMonument;
out vec3 vP;
void main(){
  vec3 p=vec3(aC.x*(uCW*.5+7.),0.,mix(mix(-3.5,-12.,uMonument),10.,aC.y*.5+.5));
  vP=p;
  gl_Position=vec4((p.x-uCam.x)*uF/uAspect,(p.y-uCam.y)*uF,0.,uCam.z-p.z);
}`;

export const FLOOR_FS = `#version 300 es
precision highp float;
` + NOISE + AURORA_GLSL + SURFACE_GLSL + DUET_GLSL + GALAXY_GLSL + `
uniform float uTime, uCW, uGain, uIntro, uCH, uHeartTime, uMonument, uTide, uScenic, uCouple, uValley;
uniform float uAtmosphere, uAtmospherePulse;
uniform float uOpeningCascade, uOpeningCascadeTime;
uniform vec3 uCam;
in vec3 vP;
out vec4 o;
float ss(float a,float b,float x){ float t=clamp((x-a)/(b-a),0.,1.); return t*t*(3.-2.*t); }
` + OPENING_CASCADE_GLSL + `
void main(){
  float edge=ss(uCW*.5+3.5,uCW*.5-1.5,abs(vP.x));
  float fore=exp(-max(vP.z,0.)*.36), back=exp(-max(-vP.z,0.)*mix(1.4,.3,uMonument));
  float n=fbm(vP.xz*.28+vec2(uTime*.02,-uTime*.015));
  vec3 c=mix(vec3(.1,.2,.95),vec3(.42,.28,1.),ss(.4,.75,n))*edge*fore*back*(.09+.07*n);
  c+=vec3(.5,.66,1.)*exp(-pow(vP.z-1.,2.)*1.2)*edge*.06;
  // Follow the actual landing depth of the dense main layer. Its afterglow
  // spreads softly along that footprint rather than pooling on a straight row.
  vec2 arrival=auroraField(vP.x,1.05,uCH,uHeartTime,uTide);
  float floorScale=min(1.,uCam.z/9.); floorScale*=floorScale;
  float landing=surfaceDepth(vP.x,.5,uCW,uHeartTime,uCam.z,1.,1.,uValley)+.45*floorScale;
  float pool=exp(-pow((vP.z-landing)/2.2,2.))*edge;
  vec3 aurora=mix(vec3(.12,.28,.9),vec3(.58,.8,1.),arrival.y);
  c=mix(c,c*.5+aurora*pool*(.012+arrival.y*.1),uMonument*uScenic);
  // A faint afterglow carries both hues onto the existing floor footprint.
  // Mirrored fibres supply the actual moving reflection above this soft pool.
  vec3 pair=duetField(vP.x,4.,uCH,uHeartTime);
  vec3 tint=duetPalette(pair);
  float floorLight=dot(c,vec3(.2126,.7152,.0722));
  c=mix(c,tint*floorLight/max(dot(tint,vec3(.2126,.7152,.0722)),.1),uCouple*uScenic*.65);
  if(uValley>.5){
    vec3 nebula=galaxyPalette(vP.x,2.5,uHeartTime,n);
    c=mix(c,nebula*floorLight/max(dot(nebula,vec3(.2126,.7152,.0722)),.18)*.85,uScenic*.9);
  }
  // Broken pools of distant afterglow end softly before the floor quad's edge.
  // Their entire motion follows the same pausable clock as the heart.
  if(uAtmosphere>.001){
    float distantZ=-9.+.65*sin(vP.x*.17+uHeartTime*.014);
    float spread=exp(-pow((vP.z-distantZ)/2.3,2.));
    float patches=.65*exp(-pow((vP.x+4.)/5.5,2.))+.45*exp(-pow((vP.x-6.5)/4.,2.));
    float soften=ss(-12.,-10.4,vP.z)*edge;
    vec3 afterglow=mix(vec3(.3,.39,.55),vec3(.5,.41,.4),uAtmospherePulse*.25);
    c+=afterglow*spread*patches*soften*(.035+.025*uAtmospherePulse)*uAtmosphere;
  }
  vec3 impact=vec3(0.);
  if(uOpeningCascade>.001 && uValley>.5){
    float seed=.25+.65*vnoise(vec2(vP.x*1.7,17.));
    vec2 contact=openingLanding(vP.x,seed,uOpeningCascadeTime,uCW,uCH,0.);
    float dz=vP.z-landing;
    float width=.16+min(.55,contact.y*.8);
    float core=dz/width, halo=dz/(width*2.3);
    float patches=ss(.3,.75,n)*(.5+.5*vnoise(vec2(vP.x*3.2,4.)));
    vec3 tint=mix(vec3(.68,.83,1.),vec3(1.,.83,.69),n*.45);
    impact=tint*contact.x*(exp(-core*core)*.6+exp(-halo*halo)*.22)
      *patches*edge*.34*uOpeningCascade*uScenic;
  }
  // Contact light has its own arrival envelope, so early landings are visible
  // before the ordinary floor's slower introduction begins.
  o=vec4(c*uGain*ss(1.2,3.,uIntro)+impact,0.);
}`;

export const POST_VS = `#version 300 es
out vec2 vUv;
void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.; vUv=p*.5+.5; gl_Position=vec4(p,0.,1.); }`;

export const DOWN_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc; uniform vec2 uTexel;
in vec2 vUv; out vec4 o;
vec3 s(float x,float y){ return texture(uSrc,vUv+vec2(x,y)*uTexel).rgb; }
void main(){
  vec3 r=s(0.,0.)*.125
    +(s(-2.,2.)+s(2.,2.)+s(-2.,-2.)+s(2.,-2.))*.03125
    +(s(0.,2.)+s(-2.,0.)+s(2.,0.)+s(0.,-2.))*.0625
    +(s(-1.,1.)+s(1.,1.)+s(-1.,-1.)+s(1.,-1.))*.125;
  o=vec4(r,1.);
}`;

export const UP_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc; uniform vec2 uTexel;
in vec2 vUv; out vec4 o;
vec3 s(float x,float y){ return texture(uSrc,vUv+vec2(x,y)*uTexel).rgb; }
void main(){
  vec3 r=(s(-1.,-1.)+s(1.,-1.)+s(-1.,1.)+s(1.,1.))+(s(0.,-1.)+s(0.,1.)+s(-1.,0.)+s(1.,0.))*2.+s(0.,0.)*4.;
  o=vec4(r/16.,1.);
}`;

export const BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc; uniform vec2 uDir;
in vec2 vUv; out vec4 o;
void main(){
  vec3 r=texture(uSrc,vUv).rgb*.2270;
  r+=(texture(uSrc,vUv+uDir*1.3846).rgb+texture(uSrc,vUv-uDir*1.3846).rgb)*.3162;
  r+=(texture(uSrc,vUv+uDir*3.2308).rgb+texture(uSrc,vUv-uDir*3.2308).rgb)*.0703;
  o=vec4(r,1.);
}`;

export const COMPOSITE_FS = `#version 300 es
precision highp float;
` + ATMOSPHERE_GLSL + COSMOS_GLSL + OPENING_GLSL + `
uniform sampler2D uScene, uBloom, uRefl;
uniform float uBloomK, uReflK, uFloorV, uTime, uHasRefl;
uniform float uAtmosphere, uAtmospherePulse, uHeartTime, uF, uAspect;
uniform float uCosmos, uMeteorMotion, uPixelRatio;
uniform vec3 uCam;
uniform vec2 uRes;
in vec2 vUv; out vec4 o;
float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
vec3 tone(vec3 c){ vec3 k=vec3(.7); vec3 over=max(c-k,0.); return min(c,k)+(1.-k)*(1.-exp(-over/(1.-k))); }
vec3 skyProjection(float depth){
  float scale=(uCam.z+18.)/(uCam.z+depth);
  return vec3(uCam.xy*(1.-scale),scale);
}
void main(){
  vec2 uv=vUv;
  vec3 c=texture(uScene,uv).rgb;
  if(uHasRefl>.5){
    float below=clamp((uFloorV-uv.y)*uRes.y*.25,0.,1.);
    float depth=max(uFloorV-uv.y,0.);
    float rip=sin(uv.y*uRes.y*.085+uTime*1.2)*.6+sin(uv.y*uRes.y*.027-uTime*.7)*.4;
    vec2 ruv=uv+vec2(rip*.004*min(depth*6.,1.),0.);
    c+=texture(uRefl,ruv).rgb*uReflK*below;
  }
  c+=texture(uBloom,uv).rgb*uBloomK;
  if(uAtmosphere>.001 || uCosmos>.001){
    vec2 ray=(uv*2.-1.)*vec2(uAspect,1.)/uF;
    vec2 world=uCam.xy+ray*(uCam.z+18.);
    vec3 haze=atmosphereLight(world,uHeartTime,uAtmospherePulse);
    float foreground=dot(c,vec3(.2126,.7152,.0722));
    c+=haze*uAtmosphere*(1.-smoothstep(.008,.075,foreground));
    if(uCosmos>.001){
      // Fixed stars occupy two more distant planes. Their size is measured in
      // CSS pixels, so high-DPI screens retain fine points rather than blobs.
      vec2 deepWorld=uCam.xy+ray*(uCam.z+45.);
      vec2 farWorld=uCam.xy+ray*(uCam.z+85.);
      float deepPixel=2.*(uCam.z+45.)/(uF*uRes.y)*uPixelRatio;
      float farPixel=2.*(uCam.z+85.)/(uF*uRes.y)*uPixelRatio;
      vec3 stars=cosmosStars(deepWorld,deepPixel,uHeartTime,11.,skyProjection(45.))*1.2
        +cosmosStars(farWorld,farPixel,uHeartTime,73.,skyProjection(85.))*.9;
      vec3 meteor=meteorLight(deepWorld,deepPixel,uHeartTime)*uMeteorMotion;
      float sky=smoothstep(-6.,3.,deepWorld.y);
      float clear=1.-smoothstep(.018,.18,foreground);
      c+=(stars+meteor)*sky*clear*uCosmos;
    }
  }
  if(uOpeningAmount>.001) c+=openingLight((uv-.5)*vec2(uAspect,1.),uPixelRatio/uRes.y);
  c=tone(c);
  vec2 d=(uv-.5)*vec2(uRes.x/uRes.y,1.);
  c*=mix(1.,smoothstep(1.3,.3,length(d)),.55);
  float g=hash(gl_FragCoord.xy+fract(uTime*7.13)*113.)-.5;
  c+=g*.03;
  o=vec4(max(c,0.),1.);
}`;
