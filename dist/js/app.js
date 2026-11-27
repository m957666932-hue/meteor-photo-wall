// Undertow — a waterfall of light in which every thread is a life.
//
// A curtain of 2,400 optical fibres hangs in the dark. Each fibre is one story, and its
// photographs flow down it as a stream. Far away the fibres are a curtain of blue light;
// closer, each thread takes its story's colour; closer still, the threads become a mosaic of
// tiny moving pictures, and finally single photographs drifting down one line. Point at a
// thread to lift it out of the curtain; touch it to open its story.
//
// The streams cost nothing extra: the fibre fragment shader works out which photograph of
// which story sits at each point of each fibre. Everything is drawn additively into a
// half-float buffer, with a mirrored, blurred copy for the floor, a mip-chain bloom, and a
// final tone-mapping pass.

import { StoryView } from './story.js';
import { clamp, smooth, damp, mulberry } from './math.js';
import { createGLHelpers } from './gl.js';
import { loadCatalog } from './catalog.js';
import { loadTextures } from './photos.js';
import { buildStories, NF } from './stories.js';
import { heartBounds, HEART_WIDTH, resolveShape } from './shape.js';
import { surfaceDepth, surfaceLayer, silkOffset } from './surface.js';
import { auroraField } from './aurora.js';
import { heartStage, photoStage, heartFall } from './heart-glow.js';
import { duetField } from './duet.js';
import { initCoupleIdentity } from './couple.js';
import { valleyHeart } from './valley.js';
import { meteorAt as sampleMeteor } from './cosmos.js';
import { OPENING_POINTS, fillOpeningTrail } from './opening.js';
import { createOpeningController } from './opening-controller.js';
import { openingCascadeAt } from './opening-cascade.js';
import { traceSample, tracePosition } from './trace.js';
import { IDLE, FIBRE_VS, FIBRE_FS, FLOOR_VS, FLOOR_FS, POST_VS, DOWN_FS, UP_FS, BLUR_FS, COMPOSITE_FS } from './shaders.js';

const canvas = document.getElementById('stream');
const CAPTURE = new URLSearchParams(location.search).has('capture');
const SHAPE = resolveShape(location.search);
const HEART = SHAPE === 'heart';
const VOLUME = HEART && new URLSearchParams(location.search).get('depth') !== 'flat';
const MONUMENT = VOLUME && new URLSearchParams(location.search).get('scene') !== 'volume';
const TIDE = MONUMENT && new URLSearchParams(location.search).get('tide') !== 'off';
const COUPLE = MONUMENT && new URLSearchParams(location.search).get('couple') !== 'off';
const VALLEY = COUPLE && new URLSearchParams(location.search).get('scene') !== 'galaxy';
const ATMOSPHERE = VALLEY && new URLSearchParams(location.search).get('atmosphere') !== 'off';
const COSMOS = ATMOSPHERE && new URLSearchParams(location.search).get('cosmos') !== 'off';
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: CAPTURE });
const body = document.body;
const $ = s => document.querySelector(s);
const $loader = $('#loader i'), $meter = $('#meter'), $cursor = $('#cursor'), $announce = $('#announce');
const MAX_RENDER_PIXELS = 3840 * 2160;
const buffers = [];
let frameId = 0, disposed = false, contextLost = false;
let importDrawn = false;
let coupleIdentity = null;
// The optional local inscription never blocks texture loading or the renderer.
initCoupleIdentity({ enabled: COUPLE }).then(identity => {
  if (disposed) return;
  coupleIdentity = identity;
  identity.setPresence(view?.isOpen ? 0 : (1 - smooth(.025, .23, zoomT())) * openingState.identity);
});

function showError(error, reload = false) {
  cancelTrace('error');
  opening.finish(); openingState = opening.state; updateOpeningUI();
  coupleIdentity?.setPresence(0);
  body.classList.add('ready');
  const message = $('#error');
  message.textContent = error.message || String(error); message.hidden = false;
  $('#recovery').hidden = false;
  $('#demo-link').hidden = false;
  $('#reload-renderer').hidden = !reload;
}
$('#reload-renderer').addEventListener('click', () => location.reload());
canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault(); contextLost = true;
  view?.hide(); sleeping = true;
  cancelAnimationFrame(frameId);
  showError(new Error('The graphics context was lost. Reload to restore the light curtain. Your local photos are unchanged.'), true);
});
canvas.addEventListener('webglcontextrestored', () => {
  showError(new Error('The graphics context is available again. Reload to rebuild the light curtain.'), true);
});

const SEG = 64;           // segments per fibre
const CH = 15;            // maximum height of the light curtain
const YB = 1.05;          // height where fibres start to bend onto the floor
const F = 1.6;            // focal length (NDC)
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
let openingStorage;
try { openingStorage = localStorage; } catch { /* local preferences are optional */ }
const opening = createOpeningController({ enabled: VALLEY, reduced: REDUCED,
  search: location.search, hash: location.hash, storage: openingStorage });
let openingState = opening.state;
const cascadeStrength = () => openingState.mode === 'full' && openingState.active ? openingState.amount : 0;
const openingTrail = new Float32Array(OPENING_POINTS * 4);
const openingCopy = $('#opening-copy'), openingSkip = $('#opening-skip'), openingReplay = $('#opening-replay');
function updateOpeningUI() {
  const wasActive = body.classList.contains('opening');
  body.classList.toggle('opening', openingState.active);
  openingSkip.hidden = !openingState.active;
  openingReplay.hidden = !VALLEY || openingState.active || !view || view.isOpen || disposed || contextLost;
  if (!openingState.active && document.activeElement === openingSkip) canvas.focus({ preventScroll: true });
  openingCopy.hidden = openingState.caption < .002;
  openingCopy.style.setProperty('--opening-caption', openingState.caption.toFixed(3));
  openingCopy.setAttribute('aria-hidden', String(openingState.caption < .05));
  if (wasActive && !openingState.active) $announce.textContent = '相册已展开。右下角可重播开场。';
}
function skipOpening() {
  if (!openingState.active) return;
  paused = false;
  opening.skip();
  openingState = opening.state;
  updateOpeningUI();
}
openingSkip.addEventListener('click', skipOpening);
function replayOpening() {
  cancelTrace('replay');
  if (!VALLEY || !view || view.isOpen || disposed || contextLost || !opening.replay()) return;
  paused = false; sleeping = false; last = performance.now();
  heartTime = 0; intro = 0; time = 0;
  anchor = null; drag = null; pinch = null; touches.clear();
  cam.x = HOME_X; cam.y = HOME_Y; cam.vx = cam.vy = 0;
  cam.lsT = LS_MIN(); cam.ls = cam.lsT - .22;
  spatialGaze.x = 0; spatialGaze.y = 0;
  pointer.inside = false; kbLine = -1;
  hover.line = -1; hover.t = 0;
  body.classList.remove('over-line', 'zooming', 'dragging');
  openingState = opening.state; coupleIdentity?.setPresence(0); updateOpeningUI();
  $announce.textContent = '开场重新播放。点击画面、跳过开场按钮或按 Escape 可进入相册。';
  canvas.focus({ preventScroll: true });
}
openingReplay.addEventListener('click', replayOpening);

const rng = mulberry(0x2545f491);

// ────────────────────────────────────────────────────────────── state

let W = innerWidth, H = innerHeight, DPR = Math.min(devicePixelRatio || 1, 2), PW = 1, PH = 1;
let CW = 18, SPACING = CW / NF, PHOTO_W = 0.8 * SPACING, SLOT = 1.9 * PHOTO_W;
let stories = [], photos = [];
const fib = {
  x0: new Float32Array(NF), seed: new Float32Array(NF), speed: new Float32Array(NF),
  top: new Float32Array(NF), bottom: new Float32Array(NF),
  depth: new Float32Array(NF),
  heartTop: new Float32Array(NF), heartBottom: new Float32Array(NF),
  o: new Float32Array(NF), v: new Float32Array(NF), py: new Float32Array(NF).fill(CH * 0.5), phase: new Float64Array(NF),
  flow: new Float64Array(NF), hold: new Float32Array(NF),   // hold: 1 while a thread is being looked at
};
const P = {}, T = {}, vaos = {};
let RT = null, arrTex = null;
let program, dataTexture, updateTexture, target, freeTarget;

const cam = { x: 0, y: 0, ls: 0, lsT: 0, vx: 0, vy: 0 };
const spatialGaze = { x: 0, y: 0 };
let anchor = null, motion = 1;
const pointer = { x: -1, y: -1, inside: false, speed: 0, reach: 0, wvx: 0, lastX: -1 };
const hover = { line: -1, t: 0, origin: 0, started: -99 };
let kbLine = -1;
const select = { line: -1, t: 0, target: 0 };
const pluck = { line: -1, age: 99, amp: 0 };
const idle = Array.from({ length: IDLE }, () => ({ line: -1, age: 99 }));
let idleNext = 2.5;
let flow = 1, paused = false, time = 0, heartTime = 0, intro = 0, lastInput = 0;
let sleeping = false, last = performance.now(), zoomUntil = 0;
let drag = null, pinch = null;
const touches = new Map();
const interruptedTracePointers = new Set();
let view = null, lsBeforeStory = null;
let floorDepth = 0;
let timelines = [], traceFlight = null, traceReturn = null;

// A native import dialog may open before WebGL has finished starting. Freeze
// the visual clock while it is open, preserving the user's existing pause.
function sceneDialogChanged(event) {
  if (event.detail?.open) cancelTrace('dialog');
  for (const id of [...touches.keys(), ...interruptedTracePointers]) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  interruptedTracePointers.clear();
  touches.clear(); anchor = drag = pinch = null;
  pointer.inside = false; hover.line = -1; hover.t = 0; kbLine = -1;
  body.classList.remove('pointer', 'over-line', 'dragging', 'zooming');
  importDrawn = false; last = performance.now();
}
document.addEventListener('undertow:import-toggle', sceneDialogChanged);
document.addEventListener('undertow:timeline-toggle', sceneDialogChanged);

const FRAME_TOP = CH + 2.4, FRAME_BOTTOM = -4.6;
const HOME_X = VALLEY ? 0 : MONUMENT ? 1.2 : 0;
const HOME_Y = VALLEY ? 5.4 : MONUMENT ? 6.1 : (FRAME_TOP + FRAME_BOTTOM) / 2;
// The monumental view crops the upper suspension and lets the side walls
// extend beyond portrait screens. Older comparison views keep their full fit.
const fitScale = () => VALLEY ? H / (W / H < 0.8 ? 19.8 : 19.6)
  : MONUMENT ? H / (W / H < 0.8 ? 17.2 : 15.4)
  : Math.min(H / (FRAME_TOP - FRAME_BOTTOM), W / (CW + 3.4));
const LS_MIN = () => Math.log(fitScale() * 0.94);
const LS_MAX = () => Math.log(Math.min(W, H) * 0.55 / PHOTO_W);
const camDist = () => F * H / (2 * Math.exp(cam.ls));
const zoomT = () => clamp((cam.ls - LS_MIN()) / (LS_MAX() - LS_MIN()), 0, 1);
const backgroundAmount = () => ATMOSPHERE ? (1 - smooth(.025, .32, zoomT()))
  * (REDUCED ? 1 : smooth(.8, 3, intro)) * (1 - select.t) : 0;
// Let stars and the opening meteor appear with the first rendered scene,
// independently of the slower cloud/curtain introduction.
const cosmosAmount = () => COSMOS ? (1 - smooth(.025, .32, zoomT()))
  * (REDUCED ? 1 : smooth(0, .45, intro)) * (1 - select.t) : 0;
const backgroundPulse = () => valleyHeart(0, 8.3, heartTime)[2];

function unproject(sx, sy, z = 0) {
  const d = camDist() - z;
  return { x: cam.x + (sx / W * 2 - 1) * (W / H) * d / F, y: cam.y + (1 - sy / H * 2) * d / F };
}
function project(x, y, z = 0) {
  const d = camDist() - z;
  return { x: ((x - cam.x) * F / d / (W / H) + 1) / 2 * W, y: (1 - (y - cam.y) * F / d) / 2 * H };
}

function updateDepths() {
  if (!VOLUME) return;
  const distance = camDist();
  floorDepth = 0;
  for (let i = 0; i < NF; i++) {
    fib.depth[i] = surfaceDepth(fib.x0[i], fib.seed[i], CW, heartTime, distance, 1, MONUMENT ? 1 : 0, VALLEY ? 1 : 0);
    floorDepth = Math.min(floorDepth, fib.depth[i]);
  }
}

function fibrePoint(i, y) {
  return { x: fib.x0[i] + disp(i, y) + silkOffset(fib.x0[i], y, CH, heartTime, motion, VOLUME ? 1 : 0),
    y, z: fib.depth[i] };
}
function projectFibre(i, y) {
  const point = fibrePoint(i, y);
  return project(point.x, point.y, point.z);
}

// Read-only diagnostics for the light-trail phase before photographs resolve.
function fallingAt(i, cycle = 0) {
  const ppu = F * H / (2 * (camDist() - fib.depth[i]));
  const fall = heartFall(fib.seed[i], heartTime);
  const worldY = fib.top[i] - (cycle * fall.periodPx - fall.offsetPx) / ppu;
  const screen = projectFibre(i, worldY);
  const photoWidthPx = PHOTO_W * ppu;
  const stage = HEART ? heartStage(photoWidthPx) : 0;
  const eligible = fib.seed[i] * 37.13 % 1 < 0.055;
  return { line: i, cycle, worldY, x: screen.x, y: screen.y, ...fall,
    photoWidthPx, stage, photoStage: HEART ? photoStage(photoWidthPx) : 1,
    eligible, clock: heartTime,
    visible: eligible && stage > 0.01 && worldY > YB + 0.5 && worldY < CH - 0.5 };
}

function anchorAt(sx, sy) {
  const line = VOLUME && view && !view.isOpen ? pickLine(sx, sy) : -1;
  const z = line >= 0 ? fib.depth[line] : 0;
  const p = unproject(sx, sy, z);
  return { wx: p.x, wy: p.y, sx, sy, line, z,
    localX: line >= 0 ? p.x - fibrePoint(line, p.y).x : 0 };
}

// ────────────────────────────────────────────────────────────── world

function buildFibres() {
  // Full-length fibres continue above and around the heart's soft light field.
  // Extra dark threads at either side let its edges dissolve into the curtain.
  CW = HEART ? HEART_WIDTH + 4 : clamp(CH * (W / H) * 0.8, 8.5, 22);
  SPACING = CW / NF; PHOTO_W = 0.8 * SPACING; SLOT = 1.9 * PHOTO_W;
  const rows = Math.ceil(NF / 1024), fs = new Float32Array(1024 * rows * 4);
  const bounds = new Float32Array(1024 * rows * 4);
  for (let i = 0; i < NF; i++) {
    fib.x0[i] = -CW / 2 + (i + 0.5 + (rng() - 0.5) * 0.2) * SPACING;
    fib.seed[i] = rng(); fib.speed[i] = 0.8 + rng() * 0.45; fib.phase[i] = rng() * 50 * SLOT;
    fs.set([fib.x0[i], fib.seed[i], fib.speed[i], rng()], i * 4);
    const span = HEART ? heartBounds(fib.x0[i], HEART_WIDTH, CH - 0.9) : { top: CH, bottom: YB };
    fib.top[i] = CH; fib.bottom[i] = YB;
    fib.heartTop[i] = span.top; fib.heartBottom[i] = span.bottom;
    const side = HEART ? smooth(HEART_WIDTH / 2 + 0.85, HEART_WIDTH / 2 - 0.45, Math.abs(fib.x0[i])) : 0;
    bounds.set([span.top, span.bottom, side, 0], i * 4);
  }
  T.fibS = dataTexture(1024, rows, fs);
  T.fibD = dataTexture(1024, rows, new Float32Array(1024 * rows * 4));
  T.bounds = dataTexture(1024, rows, bounds);
}

function uploadStories() {
  const data = new Float32Array(1024 * Math.ceil(NF * 3 / 1024) * 4);
  stories.forEach((s, i) => {
    const L = s.chapters.map(c => c.layer);
    data.set([s.chapters.length, ...s.col], i * 12);
    data.set([L[0] ?? 0, L[1] ?? 0, L[2] ?? 0, L[3] ?? 0, L[4] ?? 0, L[5] ?? 0, L[6] ?? 0, L[7] ?? 0], i * 12 + 4);
  });
  T.story = dataTexture(1024, Math.ceil(NF * 3 / 1024), data);
  T.layers = dataTexture(photos.length, 1, new Float32Array(photos.flatMap(p => [p.aspect, 0, 0, 0])));
}

function disp(i, y) { // mirrors disp() in the shaders, for picking threads
  const x0 = fib.x0[i];
  const top = fib.top[i];
  const hang = clamp((top - y) / top, 0, 1), anchorF = smooth(0, 0.18, hang);
  const wind = (Math.sin(time * 0.55 + x0 * 0.9 + y * 0.21) * 0.035 + Math.sin(time * 0.31 - x0 * 0.37 + y * 0.07) * 0.05) * hang * motion * (i === hover.line ? 1 - hover.t : 1);
  const d = (y - fib.py[i]) / motion;
  const push = fib.o[i] * Math.exp(-d * d / (d > 0 ? 3 : 10));
  let pl = 0;
  if (i === pluck.line) {
    const dist = (top - y) / motion, front = pluck.age * 10;
    pl = pluck.amp * Math.exp(-pluck.age * 1.4) * Math.sin(dist * 2.2 - pluck.age * 14) * smooth(front + 0.1, front - 2.5, dist);
  }
  return (wind + push + pl) * anchorF;
}
// The thread nearest a point on screen, with a little stickiness so hovering feels calm.
function pickLine(sx, sy) {
  if (VOLUME) return pickVolumeLine(sx, sy);
  const p = unproject(sx, sy);
  if (p.y < -0.4 || p.y > CH + 0.25 || Math.abs(p.x) > CW / 2 + 1.4) return -1;
  const y = clamp(p.y, YB, CH), scale = Math.exp(cam.ls);
  const tol = Math.max(10 / scale, SPACING * 0.6);
  const est = Math.round((p.x + CW / 2) / SPACING - 0.5), K = Math.min(80, Math.ceil(tol / SPACING) + 3);
  let best = -1, bd = Infinity;
  const inSpan = k => p.y <= fib.top[k] + 3 / scale;
  for (let k = Math.max(0, est - K); k <= Math.min(NF - 1, est + K); k++) {
    if (!inSpan(k)) continue;
    const d = Math.abs(fib.x0[k] + disp(k, y) - p.x);
    if (d < bd) { bd = d; best = k; }
  }
  if (bd > tol) return -1;
  if (hover.line >= 0 && hover.line !== best && Math.abs(hover.line - best) < K && inSpan(hover.line)) {
    const dh = Math.abs(fib.x0[hover.line] + disp(hover.line, y) - p.x);
    if (dh < bd + 2.5 / scale) return hover.line;
  }
  return best;
}

// Test the ray at each fibre's actual depth. A cheap, conservative x bound
// discards distant lines before evaluating the shared wave geometry.
function pickVolumeLine(sx, sy) {
  const distance = camDist(), nx = (sx / W * 2 - 1) * (W / H) / F, ny = (1 - sy / H * 2) / F;
  let best = -1, bestDistance = Infinity, oldDistance = Infinity;
  for (let i = 0; i < NF; i++) {
    const d = distance - fib.depth[i], scale = F * H / (2 * d);
    const y = cam.y + ny * d;
    if (y < YB - 0.15 || y > CH + 3 / scale) continue;
    const x = cam.x + nx * d, tol = Math.max(10, SPACING * scale * 0.6);
    if (Math.abs(fib.x0[i] - x) > 0.85 * motion + Math.abs(fib.o[i]) + tol / scale) continue;
    const yy = clamp(y, YB, CH);
    const px = fib.x0[i] + disp(i, yy) + silkOffset(fib.x0[i], yy, CH, heartTime, motion);
    const delta = Math.abs(px - x) * scale;
    if (delta > tol) continue;
    if (i === hover.line) oldDistance = delta;
    if (delta < bestDistance - 0.2 || (Math.abs(delta - bestDistance) <= 0.2 && fib.depth[i] > (fib.depth[best] ?? -Infinity))) {
      best = i; bestDistance = delta;
    }
  }
  if (best >= 0 && hover.line >= 0 && oldDistance < bestDistance + 2.5) return hover.line;
  return best;
}
// Which moment of a thread's story sits at height y (only meaningful once photographs are visible).
function chapterAt(i, y) {
  const n = stories[i].chapters.length, slot = Math.floor(((fib.top[i] - y) - fib.phase[i]) / SLOT);
  return ((slot % n) + n) % n;
}

// ────────────────────────────────────────────────────────────── stories

function announceTrace(active, flight, canceled = false) {
  body.classList.toggle('tracing', active);
  window.dispatchEvent(new CustomEvent('undertow:trace-state', { detail: {
    active, line: flight?.line, title: flight?.title, canceled,
  } }));
}
function cancelTrace(reason = 'cancel') {
  if (!traceFlight) return false;
  const previous = traceFlight; traceFlight = null;
  cam.lsT = cam.ls; cam.vx = cam.vy = 0;
  anchor = null; kbLine = -1; pointer.inside = false;
  announceTrace(false, previous, true);
  if (reason === 'cancel') $announce.textContent = '已停止追溯，可以继续浏览光幕。';
  return true;
}
function startTraceAnchor(flight) {
  const point = fibrePoint(flight.line, flight.y);
  flight.fromLs = cam.ls;
  flight.offset = { x: point.x - cam.x, y: point.y - cam.y };
  flight.fromDistance = camDist() - point.z;
}
function traceTo(value) {
  if (!view || view.isOpen || disposed || contextLost) return false;
  const line = typeof value === 'number' ? value : stories.findIndex(story => story.id === value);
  if (!Number.isInteger(line) || line < 0 || line >= NF) return false;
  cancelTrace('replace');
  if (openingState.active) { opening.finish(); openingState = opening.state; updateOpeningUI(); }
  const origin = { x: cam.x, y: cam.y, ls: cam.ls, lsT: cam.lsT };
  const y = CH * .55, screen = projectFibre(line, y);
  const offscreen = screen.x < W * .08 || screen.x > W * .92 || screen.y < H * .08 || screen.y > H * .92;
  const pullback = !REDUCED && offscreen && cam.ls > LS_MIN() + 1.1 ? .65 : 0;
  const flight = traceFlight = { line, id: stories[line].id, title: stories[line].title,
    y, origin, elapsed: 0, progress: 0, pullback, duration: REDUCED ? .18 : 2.35,
    overviewLs: Math.min(cam.ls, LS_MIN() + .5), fromLs: cam.ls, offset: null };
  anchor = drag = pinch = null; touches.clear();
  cam.vx = cam.vy = 0; spatialGaze.x = spatialGaze.y = 0;
  pointer.inside = false; kbLine = line;
  if (!pullback) startTraceAnchor(flight);
  announceTrace(true, flight);
  $announce.textContent = `正在追溯「${flight.title}」。按 Escape 可取消。`;
  canvas.focus({ preventScroll: true });
  return true;
}
function advanceTraceZoom(dt) {
  const flight = traceFlight;
  flight.elapsed += dt;
  if (flight.elapsed < flight.pullback) {
    cam.ls = traceSample(flight.elapsed, flight.pullback, flight.origin.ls, flight.overviewLs).ls;
    cam.x = flight.origin.x; cam.y = flight.origin.y;
  } else {
    if (!flight.offset) cam.ls = flight.overviewLs;
    const targetLs = clamp(Math.log(10 / PHOTO_W), LS_MIN(), LS_MAX());
    const sample = traceSample(flight.elapsed - flight.pullback, flight.duration,
      flight.offset ? flight.fromLs : flight.overviewLs, targetLs);
    flight.progress = sample.progress; flight.ease = sample.ease; flight.arrived = sample.done;
    cam.ls = sample.ls;
  }
  cam.ls = clamp(cam.ls, Math.min(LS_MIN(), flight.origin.ls), LS_MAX()); cam.lsT = cam.ls;
}
function positionTrace() {
  const flight = traceFlight;
  if (flight.elapsed < flight.pullback) return;
  if (!flight.offset) startTraceAnchor(flight);
  const point = fibrePoint(flight.line, flight.y);
  const position = tracePosition(point, flight.offset, flight.fromDistance, camDist() - point.z, flight.ease);
  cam.x = position.x; cam.y = position.y;
}
function finishTrace() {
  const flight = traceFlight; traceFlight = null;
  traceReturn = flight.origin; lsBeforeStory = flight.origin.lsT;
  announceTrace(false, flight);
  openStory(flight.line, { chapter: 0, x: W * .5 });
}
addEventListener('hashchange', () => cancelTrace('route'));

function openStory(i, { chapter = null, x = null } = {}) {
  if (i < 0 || view.isOpen) return;
  const sx = x ?? projectFibre(i, (fib.top[i] + fib.bottom[i]) * 0.5).x;
  pluck.line = i; pluck.age = 0; pluck.amp = 0.12 * motion;
  view.open(i, { chapter, x: clamp(sx, 0, W) });
}
function onStoryShow(i) {
  if (openingState.active) { opening.finish(); openingState = opening.state; updateOpeningUI(); }
  coupleIdentity?.setPresence(0);
  select.line = i; select.target = 1;
  if (lsBeforeStory == null) lsBeforeStory = cam.lsT;
  hideLabel();
}
function onStoryCovered() { sleeping = true; }
function onStoryHide() {
  sleeping = false; last = performance.now();
  select.target = 0;
  if (lsBeforeStory != null) { cam.lsT = lsBeforeStory; lsBeforeStory = null; }
  if (traceReturn) {
    cam.x = traceReturn.x; cam.y = traceReturn.y; cam.vx = cam.vy = 0;
    traceReturn = null;
  }
  canvas.focus({ preventScroll: true });
}

// ────────────────────────────────────────────────────────────── input

function markInput() { lastInput = performance.now(); }
function showMeter() { zoomUntil = performance.now() + 1100; }
function zoomBy(delta, sx, sy) {
  cancelTrace('zoom');
  anchor = anchorAt(sx, sy);
  cam.lsT = clamp(cam.lsT + delta, LS_MIN(), LS_MAX());
  showMeter();
}
function hideLabel() { body.classList.remove('over-line'); }
function announce(i) { const s = stories[i]; $announce.textContent = `${s.title}. ${s.chapters.length} moments. Press Enter to open.`; }

canvas.addEventListener('wheel', e => {
  e.preventDefault(); markInput();
  if (view?.isOpen || openingState.active) return;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? H : 1;
  zoomBy(-e.deltaY * unit * (e.ctrlKey ? 0.014 : 0.003), e.clientX, e.clientY);
}, { passive: false });

canvas.addEventListener('pointerdown', e => {
  if (!view) return;
  if (traceFlight || interruptedTracePointers.size) {
    cancelTrace(); interruptedTracePointers.add(e.pointerId);
    canvas.setPointerCapture(e.pointerId); e.preventDefault(); return;
  }
  if (openingState.active) { e.preventDefault(); skipOpening(); return; }
  canvas.setPointerCapture(e.pointerId); markInput();
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2) {
    const [a, b] = [...touches.values()];
    pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), ls: cam.lsT }; drag = null;
    return;
  }
  drag = { ...anchorAt(e.clientX, e.clientY), t: performance.now(), moved: false, touch: e.pointerType !== 'mouse' };
  cam.vx = cam.vy = 0;
});
canvas.addEventListener('pointermove', e => {
  if (traceFlight || interruptedTracePointers.has(e.pointerId)) return;
  pointer.x = e.clientX; pointer.y = e.clientY; pointer.inside = true;
  body.classList.add('pointer');
  $cursor.style.transform = `translate3d(${e.clientX}px,${e.clientY}px,0)`;
  kbLine = -1;
  if (!touches.has(e.pointerId)) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  markInput();
  if (pinch && touches.size === 2) {
    const [a, b] = [...touches.values()];
    const target = clamp(pinch.ls + Math.log(Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist), LS_MIN(), LS_MAX());
    zoomBy(target - cam.lsT, (a.x + b.x) / 2, (a.y + b.y) / 2);
    return;
  }
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) { drag.moved = true; body.classList.add('dragging'); }
  if (drag.moved) anchor = { wx: drag.wx, wy: drag.wy, line: drag.line, z: drag.z, localX: drag.localX, sx: e.clientX, sy: e.clientY, drag: true };
});
function endPointer(e) {
  if (interruptedTracePointers.delete(e.pointerId)) return;
  touches.delete(e.pointerId);
  if (touches.size < 2) pinch = null;
  body.classList.remove('dragging');
  if (!drag) return;
  const d = drag; drag = null;
  if (d.moved) { anchor = null; return; }
  if (e.type === 'pointercancel' || performance.now() - d.t > 600 || view.isOpen) return;
  const i = pickLine(e.clientX, e.clientY);
  if (i < 0) return;
  // A tap on a touch screen first lifts the thread out; a second tap on it opens the story.
  if (d.touch && hover.line !== i) { kbLine = i; announce(i); return; }
  const p = unproject(e.clientX, e.clientY, fib.depth[i]);
  const scale = Math.exp(cam.ls) * camDist() / (camDist() - fib.depth[i]);
  const readable = SLOT * scale > 40 && p.y > YB && p.y < fib.top[i];
  openStory(i, { chapter: readable ? chapterAt(i, p.y) : null, x: e.clientX });
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => { pointer.inside = false; body.classList.remove('pointer'); });
canvas.addEventListener('contextmenu', e => e.preventDefault());

addEventListener('keydown', e => {
  if (!view || view.isOpen || body.classList.contains('import-open') || body.classList.contains('timeline-open')) return;
  if (traceFlight && e.key === 'Escape') { e.preventDefault(); cancelTrace(); return; }
  if (e.target.closest?.('button, a, input, textarea, select, [contenteditable="true"]')) return;
  markInput();
  const k = e.key;
  if (traceFlight) {
    if (k === ' ') { e.preventDefault(); paused = !paused; }
    return;
  }
  if (openingState.active) {
    if (k === 'Escape' || k === 'Enter') { e.preventDefault(); skipOpening(); }
    else if (k === ' ') { e.preventDefault(); paused = !paused; }
    return;
  }
  if (k === 'ArrowRight' || k === 'ArrowLeft') {
    e.preventDefault();
    const from = kbLine >= 0 ? kbLine : hover.line >= 0 ? hover.line : clamp(Math.round((unproject(W / 2, H / 2).x + CW / 2) / SPACING), 0, NF - 1);
    kbLine = clamp(from + (k === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 25 : 1), 0, NF - 1);
    announce(kbLine);
  } else if (k === 'Enter' && (kbLine >= 0 || hover.line >= 0)) {
    openStory(kbLine >= 0 ? kbLine : hover.line);
  } else if (k === '+' || k === '=') zoomBy(0.7, W / 2, H / 2);
  else if (k === '-' || k === '_') zoomBy(-0.7, W / 2, H / 2);
  else if (k === 'Escape') { anchor = null; cam.lsT = LS_MIN(); kbLine = -1; showMeter(); }
  else if (k === ' ') { e.preventDefault(); paused = !paused; }
});

function resize() {
  importDrawn = false;
  W = Math.max(1, innerWidth); H = Math.max(1, innerHeight);
  const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  const maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  DPR = Math.min(devicePixelRatio || 1, 2, Math.sqrt(MAX_RENDER_PIXELS / (W * H)), maxSize / W, maxSize / H, viewport[0] / W, viewport[1] / H);
  PW = Math.max(1, Math.round(W * DPR)); PH = Math.max(1, Math.round(H * DPR));
  canvas.width = PW; canvas.height = PH;
  if (RT) { freeTarget(RT.scene); RT.refl.forEach(freeTarget); RT.bloom.forEach(freeTarget); }
  RT = null;
  const allocated = [];
  const makeTarget = (w, h) => { const t = target(w, h); allocated.push(t); return t; };
  try {
    RT = {
      scene: makeTarget(PW, PH),
      refl: [makeTarget(PW / 2, PH / 2), makeTarget(PW / 2, PH / 2)],
      bloom: Array.from({ length: 6 }, (_, i) => makeTarget(PW / 2 ** (i + 1), PH / 2 ** (i + 1))),
    };
  } catch (error) { allocated.forEach(freeTarget); throw error; }
  if (stories.length) cam.lsT = clamp(cam.lsT, LS_MIN(), LS_MAX());
}
addEventListener('resize', () => {
  cancelTrace('resize');
  if (!RT || contextLost || disposed) return;
  try { resize(); }
  catch (error) { sleeping = true; showError(error, true); }
});

// ────────────────────────────────────────────────────────────── frame

function step(dt, now) {
  intro += dt; time += dt;
  if (!paused && !REDUCED) heartTime += dt;
  if (!paused) openingState = opening.advance(dt);
  updateOpeningUI();
  const lsMin = LS_MIN(), lsMax = LS_MAX();
  cam.lsT = clamp(cam.lsT, lsMin, lsMax);
  if (traceFlight) advanceTraceZoom(dt);
  else cam.ls = damp(cam.ls, cam.lsT, 5.5, dt);
  if (openingState.active) cam.ls = lsMin - openingState.camera;
  motion = Math.min(1, 40 / Math.exp(cam.ls));
  updateDepths();
  if (traceFlight) positionTrace();
  else if (anchor) {
    const line = anchor.line ?? -1;
    const p = unproject(anchor.sx, anchor.sy, line >= 0 ? fib.depth[line] : anchor.z ?? 0);
    if (line >= 0) anchor.wx = fibrePoint(line, anchor.wy).x + anchor.localX;
    const ox = anchor.wx - p.x, oy = anchor.wy - p.y;
    cam.x += ox; cam.y += oy;
    if (anchor.drag) { cam.vx = damp(cam.vx, ox / Math.max(dt, 1e-3), 18, dt); cam.vy = damp(cam.vy, oy / Math.max(dt, 1e-3), 18, dt); }
    else if (Math.abs(cam.ls - cam.lsT) < 0.002) anchor = null;
  } else {
    cam.x += cam.vx * dt; cam.y += cam.vy * dt;
    cam.vx *= Math.exp(-dt * 3.4); cam.vy *= Math.exp(-dt * 3.4);
  }
  const zt = zoomT(), home = 1 - smooth(0, 0.14, zt);
  coupleIdentity?.setPresence(view?.isOpen ? 0 : (1 - smooth(.025, .23, zt)) * openingState.identity);
  // A quiet, reversible look around the layered valley. Zoom anchors and drag
  // keep priority, and close photographs regain their steady reading plane.
  if (!paused) {
    const gaze = VALLEY && !REDUCED && !traceFlight && !openingState.active && pointer.inside && !anchor && !drag && !pinch && !view.isOpen
      ? 1 - smooth(0, .14, zt) : 0;
    spatialGaze.x = damp(spatialGaze.x, (pointer.x / W - .5) * .85 * gaze, 3, dt);
    spatialGaze.y = damp(spatialGaze.y, (.5 - pointer.y / H) * .28 * gaze, 3, dt);
  }
  if (!traceFlight) {
    cam.x = damp(cam.x, HOME_X + spatialGaze.x, 7 * home, dt);
    cam.y = damp(cam.y, HOME_Y + spatialGaze.y, 7 * home, dt);
  }
  cam.x = clamp(cam.x, -CW / 2 - 0.6, CW / 2 + 0.6); cam.y = clamp(cam.y, -2.5, CH + 1.2);

  // Time dilation: a waterfall far away, a slow drift up close, almost still behind an open story.
  const scale = Math.exp(cam.ls);
  motion = Math.min(1, 40 / scale);
  select.t = damp(select.t, select.target, select.target ? 3.2 : 4, dt);
  flow = damp(flow, paused ? 0 : 1 - 0.85 * select.t, 2.2, dt);
  const rate = 55 * Math.pow(0.4, zt) / scale * flow;

  // What is under the hand.
  let line = -1;
  if (traceFlight) line = traceFlight.line;
  else if (!view.isOpen && !openingState.active) {
    if (kbLine >= 0) line = kbLine;
    else if (pointer.inside && !drag?.moved && !pinch) line = pickLine(pointer.x, pointer.y);
  }
  const touched = line >= 0 && line !== hover.line;
  if (line >= 0) hover.line = line;
  hover.t = line >= 0 ? damp(hover.t, 1, 9, dt) : damp(hover.t, 0, 5, dt);
  if (hover.t < 0.01 && line < 0) hover.line = -1;

  // The hand in the curtain: threads part around the one being pointed at and swing back.
  const moved = pointer.lastX < 0 ? 0 : (pointer.x - pointer.lastX);
  pointer.lastX = pointer.x;
  pointer.speed = damp(pointer.speed, Math.abs(moved) / Math.max(dt, 1e-3), 10, dt);
  const wp = pointer.x >= 0 ? unproject(pointer.x, pointer.y, line >= 0 ? fib.depth[line] : 0) : { x: 0, y: -99 };
  pointer.wvx = damp(pointer.wvx, moved / Math.max(dt, 1e-3) / scale, 12, dt);
  const active = !traceFlight && !openingState.active && (pointer.inside || kbLine >= 0) && !pinch && !view.isOpen && (kbLine >= 0 ||
    (HEART ? line >= 0 : wp.y > -0.5 && wp.y < CH + 0.3));
  pointer.reach = damp(pointer.reach, active ? (line >= 0 ? 0.2 : 0.08) + Math.min(pointer.speed / 900, 0.6) : 0, 4, dt);
  const cx = line >= 0 ? fib.x0[line] : wp.x;
  const cy = kbLine >= 0 ? (fib.top[kbLine] + fib.bottom[kbLine]) * 0.5 : wp.y;
  if (VALLEY && touched && !paused) { hover.origin = cy; hover.started = heartTime; }
  const R = 46 / scale, R2 = R * 1.8;
  const dyn = T.fibD.data, kHold = 1 - Math.exp(-dt * 7);
  for (let i = 0; i < NF; i++) {
    const dx = fib.x0[i] - cx, ad = Math.abs(dx);
    let target = 0;
    if (active && ad < R2 && i !== line) {
      if (ad < R) target = (dx < 0 ? -1 : 1) * (R - ad) * 0.9 * pointer.reach;
      fib.v[i] += pointer.wvx * (1 - ad / R2) * 2 * dt;
      fib.py[i] = cy;
    }
    const a = 60 * (target - fib.o[i]) - 7.2 * fib.v[i];
    fib.v[i] += a * dt; fib.o[i] += fib.v[i] * dt;
    // The thread under the hand eases to a stop: its photographs and its light hold still.
    fib.hold[i] += ((i === line ? 1 : 0) - fib.hold[i]) * kHold;
    const go = dt * rate * (1 - fib.hold[i]);
    const period = SLOT * stories[i].chapters.length;
    fib.phase[i] = (fib.phase[i] + go * fib.speed[i]) % period;
    fib.flow[i] = (fib.flow[i] + go) % 4000;
    dyn[i * 4] = fib.o[i]; dyn[i * 4 + 1] = fib.py[i]; dyn[i * 4 + 2] = fib.phase[i]; dyn[i * 4 + 3] = fib.flow[i];
  }
  pluck.age += dt;

  body.classList.toggle('over-line', line >= 0);

  // Now and then a life glimmers by itself somewhere in view.
  idleNext -= dt;
  for (const g of idle) g.age += dt;
  if (!REDUCED && !traceFlight && !openingState.active && idleNext <= 0 && hover.t < 0.05 && now - lastInput > 1500) {
    const g = idle.find(g => g.age > 3.4);
    if (g) {
      const x = unproject(W * (0.15 + rng() * 0.7), H / 2).x;
      g.line = clamp(Math.round((x + CW / 2) / SPACING), 0, NF - 1); g.age = 0;
    }
    idleNext = 0.9 + rng() * 1.6;
  }

  body.classList.toggle('zooming', now < zoomUntil);
  $meter.style.setProperty('--z', zt.toFixed(4));
  if (traceFlight?.arrived) {
    // The spring and pluck have just advanced; use that final rendered point
    // before the existing story transition takes over.
    positionTrace(); finishTrace();
  }
}

function bindCommon(p, hpx, mirror) {
  const u = p.u;
  gl.uniform3f(u.uCam, cam.x, cam.y, camDist());
  gl.uniform1f(u.uF, F); gl.uniform1f(u.uAspect, W / H); gl.uniform1f(u.uHpx, hpx);
  gl.uniform1f(u.uCW, CW); gl.uniform1f(u.uCH, CH); gl.uniform1f(u.uYB, YB);
  gl.uniform1f(u.uHeart, HEART ? 1 : 0);
  gl.uniform1f(u.uHeartTime, heartTime);
  gl.uniform1f(u.uVolume, VOLUME ? 1 : 0);
  gl.uniform1f(u.uPixelRatio, hpx / H);
  gl.uniform1f(u.uMonument, MONUMENT ? 1 : 0);
  gl.uniform1f(u.uTide, TIDE ? 1 : 0);
  gl.uniform1f(u.uCouple, COUPLE ? 1 : 0);
  gl.uniform1f(u.uValley, VALLEY ? 1 : 0);
  gl.uniform1f(u.uTime, time); gl.uniform1f(u.uMotion, motion);
  gl.uniform4f(u.uPluck, pluck.line, pluck.age, pluck.amp, 0);
  gl.uniform1f(u.uMirror, mirror ? 1 : 0); gl.uniform1f(u.uIntro, openingState.curtainIntro);
  gl.uniform1f(u.uOpeningReveal, openingState.reveal);
  gl.uniform1f(u.uOpeningCascade, cascadeStrength());
  gl.uniform1f(u.uOpeningCascadeTime, openingState.visualTime);
  gl.uniform1i(u.uFibS, 0); gl.uniform1i(u.uFibD, 1);
}

function drawWorld(rt, mirror) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fb);
  gl.viewport(0, 0, rt.w, rt.h);
  if (mirror) gl.clearColor(0, 0, 0, 1); else gl.clearColor(0.006, 0.007, 0.016, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const zt = zoomT();

  if (!mirror) {
    const { p, u } = P.floor; gl.useProgram(p);
    gl.uniform3f(u.uCam, cam.x, cam.y, camDist()); gl.uniform1f(u.uF, F); gl.uniform1f(u.uAspect, W / H);
    gl.uniform1f(u.uCW, CW); gl.uniform1f(u.uTime, time); gl.uniform1f(u.uGain, (1 - 0.6 * select.t) * openingState.reveal); gl.uniform1f(u.uIntro, openingState.curtainIntro);
    gl.uniform1f(u.uCH, CH); gl.uniform1f(u.uHeartTime, heartTime);
    gl.uniform1f(u.uMonument, MONUMENT ? 1 : 0); gl.uniform1f(u.uTide, TIDE ? 1 : 0);
    gl.uniform1f(u.uCouple, COUPLE ? 1 : 0);
    gl.uniform1f(u.uValley, VALLEY ? 1 : 0);
    gl.uniform1f(u.uAtmosphere, backgroundAmount()); gl.uniform1f(u.uAtmospherePulse, backgroundPulse());
    gl.uniform1f(u.uOpeningCascade, cascadeStrength()); gl.uniform1f(u.uOpeningCascadeTime, openingState.visualTime);
    gl.uniform1f(u.uScenic, 1 - smooth(0.04, 0.42, zt));
    gl.bindVertexArray(vaos.quad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  const pr = P.fibre, u = pr.u; gl.useProgram(pr.p); bindCommon(pr, rt.h, mirror);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, T.story.t); gl.uniform1i(u.uStory, 2);
  gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, T.layers.t); gl.uniform1i(u.uLayers, 3);
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D_ARRAY, arrTex); gl.uniform1i(u.uArr, 4);
  gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, T.bounds.t); gl.uniform1i(u.uBounds, 5);
  gl.uniform1f(u.uMinPx, mirror ? 1.6 : 1.0);
  gl.uniform1f(u.uSpacing, SPACING); gl.uniform1f(u.uW, PHOTO_W); gl.uniform1f(u.uS, SLOT);
  const curtainGain = openingState.reveal + (1 - openingState.reveal) * cascadeStrength();
  gl.uniform1f(u.uGain, (mirror ? 0.55 : 0.78) * (1.05 - 0.2 * zt) * curtainGain);
  gl.uniform4f(u.uHover, hover.line, hover.t, hover.origin, Math.max(0, heartTime - hover.started));
  gl.uniform1f(u.uDim, 0.22 * hover.t);
  gl.uniform2f(u.uSelect, select.line, select.t);
  gl.uniform1fv(u.uIdleL, idle.map(g => g.line)); gl.uniform1fv(u.uIdleA, idle.map(g => g.age));
  gl.bindVertexArray(vaos.fibre);
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEG + 1) * 2, NF);
}

function post(prog, dst, setup) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null);
  gl.viewport(0, 0, dst ? dst.w : PW, dst ? dst.h : PH);
  gl.useProgram(prog.p); setup(prog.u);
  gl.bindVertexArray(vaos.empty);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function render() {
  const zt = zoomT();
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.fibS.t);
  gl.activeTexture(gl.TEXTURE1); updateTexture(T.fibD);

  // Each curved layer already reflects about its own ground position. Permit
  // the deepest landing instead of cutting the recessed centre at the z=0 row.
  const floorV = VALLEY && cam.y < 0 ? 1
    : 0.5 + 0.5 * ((0 - cam.y) * F / (camDist() - (VALLEY ? floorDepth : 0)));
  const hasRefl = floorV > -0.02;
  if (hasRefl) {
    drawWorld(RT.refl[0], true);
    gl.disable(gl.BLEND);
    const [a, b] = RT.refl;
    post(P.blur, b, u => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, a.tex); gl.uniform1i(u.uSrc, 0); gl.uniform2f(u.uDir, 0, 2.2 / a.h); });
    post(P.blur, a, u => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.uniform1i(u.uSrc, 0); gl.uniform2f(u.uDir, 1.1 / a.w, 0); });
    post(P.blur, b, u => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, a.tex); gl.uniform1i(u.uSrc, 0); gl.uniform2f(u.uDir, 0, 5 / a.h); });
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.fibS.t);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T.fibD.t);
  }

  drawWorld(RT.scene, false);

  // Bloom: a chain of progressively smaller, softer copies added back together.
  gl.disable(gl.BLEND);
  let src = RT.scene;
  for (const dst of RT.bloom) {
    const s = src;
    post(P.down, dst, u => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.uniform1i(u.uSrc, 0); gl.uniform2f(u.uTexel, 1 / s.w, 1 / s.h); });
    src = dst;
  }
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  for (let i = RT.bloom.length - 1; i > 0; i--) {
    const s = RT.bloom[i];
    post(P.up, RT.bloom[i - 1], u => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.uniform1i(u.uSrc, 0); gl.uniform2f(u.uTexel, 1 / s.w, 1 / s.h); });
  }
  gl.disable(gl.BLEND);

  post(P.composite, null, u => {
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, RT.scene.tex); gl.uniform1i(u.uScene, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, RT.bloom[0].tex); gl.uniform1i(u.uBloom, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, RT.refl[1].tex); gl.uniform1i(u.uRefl, 2);
    gl.uniform1f(u.uBloomK, (VALLEY ? .13 : .16) - (VALLEY ? .09 : .12) * smooth(.15, .6, zt));
    gl.uniform1f(u.uReflK, VALLEY ? .9 : 1);
    gl.uniform1f(u.uHasRefl, hasRefl ? 1 : 0);
    gl.uniform1f(u.uFloorV, floorV);
    gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uAtmosphere, backgroundAmount()); gl.uniform1f(u.uAtmospherePulse, backgroundPulse());
    gl.uniform1f(u.uHeartTime, heartTime);
    gl.uniform1f(u.uCosmos, cosmosAmount());
    gl.uniform1f(u.uMeteorMotion, REDUCED || openingState.active ? 0 : 1);
    gl.uniform1f(u.uOpeningTime, openingState.visualTime);
    gl.uniform1f(u.uOpeningAmount, openingState.amount);
    if (openingState.amount > 0) {
      fillOpeningTrail(openingState.visualTime, openingTrail);
      gl.uniform4fv(u.uOpeningTrail, openingTrail);
    }
    gl.uniform1f(u.uPixelRatio, PH / H);
    gl.uniform3f(u.uCam, cam.x, cam.y, camDist());
    gl.uniform1f(u.uF, F); gl.uniform1f(u.uAspect, W / H);
    gl.uniform2f(u.uRes, PW, PH);
  });
}

function frame(now) {
  if (disposed || contextLost) return;
  frameId = requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (sleeping || document.hidden) return;
  if (body.classList.contains('import-open') || body.classList.contains('timeline-open')) {
    if (!importDrawn) { render(); importDrawn = true; }
    return;
  }
  importDrawn = false;
  step(dt, now);
  render();
}

// ────────────────────────────────────────────────────────────── boot

async function boot() {
  if (!gl) throw new Error('WebGL 2 is not available');
  ({ program, dataTexture, updateTexture, target, freeTarget } = createGLHelpers(gl));
  P.fibre = program(FIBRE_VS, FIBRE_FS);
  P.floor = program(FLOOR_VS, FLOOR_FS);
  P.down = program(POST_VS, DOWN_FS);
  P.up = program(POST_VS, UP_FS);
  P.blur = program(POST_VS, BLUR_FS);
  P.composite = program(POST_VS, COMPOSITE_FS);

  const strip = new Float32Array((SEG + 1) * 4);
  for (let k = 0; k <= SEG; k++) {
    const u = k <= 40 ? 0.86 * k / 40 : 0.86 + 0.14 * (k - 40) / (SEG - 40);
    strip.set([u, -1, u, 1], k * 4);
  }
  vaos.fibre = gl.createVertexArray(); gl.bindVertexArray(vaos.fibre);
  const fibreBuffer = gl.createBuffer(); buffers.push(fibreBuffer);
  if (!vaos.fibre || !fibreBuffer) throw new Error('Could not allocate the fibre geometry.');
  gl.bindBuffer(gl.ARRAY_BUFFER, fibreBuffer); gl.bufferData(gl.ARRAY_BUFFER, strip, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  vaos.quad = gl.createVertexArray(); gl.bindVertexArray(vaos.quad);
  const quadBuffer = gl.createBuffer(); buffers.push(quadBuffer);
  if (!vaos.quad || !quadBuffer) throw new Error('Could not allocate the floor geometry.');
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  vaos.empty = gl.createVertexArray();
  if (!vaos.empty) throw new Error('Could not allocate the post-processing geometry.');
  gl.bindVertexArray(null);

  resize();
  const catalog = await loadCatalog();
  if (disposed || contextLost) return;
  $('#demo-notice').hidden = !catalog.demo;
  body.classList.toggle('demo-preview', !!catalog.demo);
  photos = catalog.photos;
  const photoById = new Map(photos.map(photo => [photo.id, photo]));
  timelines = catalog.authored.map(story => {
    const dates = story.chapters.map(chapter => chapter.date ?? photoById.get(String(chapter.photo))?.date ?? '').filter(date => date.trim());
    return { id: story.id, title: story.title, line: story.line, count: story.chapters.length,
      startDate: dates[0] || '', endDate: dates.at(-1) || '', preview: photoById.get(String(story.chapters[0].photo))?.src || '' };
  });
  arrTex = await loadTextures(gl, photos, progress => $loader.style.setProperty('--p', progress.toFixed(3)));
  if (disposed || contextLost) { gl.deleteTexture(arrTex); arrTex = null; return; }
  buildFibres();
  stories = buildStories(photos, catalog.authored, catalog.journal);
  uploadStories();

  cam.x = HOME_X; cam.y = HOME_Y; cam.lsT = LS_MIN(); cam.ls = cam.lsT - 0.25;
  updateDepths();
  view = new StoryView({ stories, onShow: onStoryShow, onCovered: onStoryCovered, onHide: onStoryHide });
  opening.start(); updateOpeningUI();
  if (openingState.active) $announce.textContent = '星河中的两束光正在相遇。点击画面、跳过开场按钮或按 Escape 可进入相册。';
  body.classList.add('ready');
  if (HEART) canvas.setAttribute('aria-label', 'A flowing curtain of light with a softly emerging heart. Each thread is a photo story. Use left and right arrows to select a thread and Enter to open it. Scroll or pinch to zoom.');
  last = performance.now();
  frameId = requestAnimationFrame(frame);
  view.route(); // a shared link opens straight into its story
  window.__undertow = { cam, stories, fib, shape: SHAPE, volume: VOLUME, monument: MONUMENT, tide: TIDE, couple: COUPLE, valley: VALLEY, atmosphere: ATMOSPHERE, cosmos: COSMOS, glowHearts: HEART, fallingAt,
    get opening() { return { ...openingState }; }, skipOpening, replayOpening,
    traceTo, cancelTrace,
    get timelines() { return timelines.map(timeline => ({ ...timeline })); },
    get paused() { return paused; },
    get trace() { return traceFlight ? { active: true, line: traceFlight.line, id: traceFlight.id,
      title: traceFlight.title, elapsed: traceFlight.elapsed, progress: traceFlight.progress } : { active: false }; },
    cascadeAt(i, y, clock = openingState.visualTime) {
      return openingCascadeAt(fib.x0[i], y, fib.seed[i], clock, CW, CH, VOLUME ? surfaceLayer(fib.seed[i]) : 0);
    },
    get cosmosStrength() { return cosmosAmount(); },
    meteorAt() { const event = sampleMeteor(heartTime); return { ...event,
      active: event.active && COSMOS && !REDUCED && !openingState.active && cosmosAmount() > .01 }; },
    get atmosphereStrength() { return backgroundAmount(); }, get atmospherePulse() { return backgroundPulse(); },
    get spatialGaze() { return { ...spatialGaze }; },
    get heartTime() { return heartTime; }, get hover() { return hover; },
    lightAt(x, y) { return auroraField(x, y, CH, heartTime, TIDE ? 1 : 0); },
    duetAt(x, y) { return duetField(x, y, CH, heartTime); },
    valleyAt(x, y) { return valleyHeart(x, y, heartTime); },
    pickLine, chapterAt, fibrePoint, projectFibre, project, unproject, openStory, zoomBy, LS_MIN, LS_MAX, get slot() { return SLOT; } };
  window.dispatchEvent(new CustomEvent('undertow:ready'));
}
function disposeGPU() {
  if (disposed) return;
  cancelTrace('dispose');
  disposed = true; cancelAnimationFrame(frameId);
  if (view) { cancelAnimationFrame(view.raf); view.clearTimers(); view.closeLightbox(true); }
  if (!gl) return;
  if (RT) { freeTarget(RT.scene); RT.refl.forEach(freeTarget); RT.bloom.forEach(freeTarget); RT = null; }
  if (arrTex) { gl.deleteTexture(arrTex); arrTex = null; }
  Object.values(T).forEach(t => gl.deleteTexture(t.t));
  Object.values(P).forEach(p => gl.deleteProgram(p.p));
  Object.values(vaos).forEach(vao => gl.deleteVertexArray(vao));
  buffers.forEach(buffer => { if (buffer) gl.deleteBuffer(buffer); });
}
addEventListener('pagehide', event => { if (!event.persisted) disposeGPU(); });
addEventListener('pageshow', () => { last = performance.now(); });
boot().catch(err => {
  console.error(err);
  disposeGPU(); showError(err, contextLost);
});
