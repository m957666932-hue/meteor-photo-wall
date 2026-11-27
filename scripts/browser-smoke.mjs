// Optional real-browser acceptance test. Playwright is a development tool only.
// Start `python serve.py --demo` first. No remote pages or images are accessed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); }
catch {
  playwright = require(process.env.PLAYWRIGHT_MODULE || path.join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
}
const base = process.env.UNDERTOW_URL || 'http://127.0.0.1:8766/';
const url = new URL('?demo=1&capture=1&intro=off', base).href;
const out = path.resolve(process.env.UNDERTOW_QA_DIR || 'outputs/qa');
await mkdir(out, { recursive: true });
const browser = await playwright.chromium.launch({ headless: true,
  ...(process.platform === 'win32' ? { channel: process.env.UNDERTOW_BROWSER_CHANNEL || 'msedge' } : {}) });
const report = { url, checks: [], errors: [], consoleErrors: [], failedRequests: [], screenshots: [] };
const check = (name, detail = true) => { report.checks.push({ name, detail }); console.log(`PASS ${name}`); };
const attach = async context => {
  await context.addInitScript(() => {
    window.__qa = { compiled: 0, linked: 0, failures: [], instances: 0 };
    const proto = WebGL2RenderingContext.prototype;
    for (const method of ['compileShader', 'linkProgram']) {
      const original = proto[method];
      proto[method] = function (object) {
        original.call(this, object);
        const shader = method === 'compileShader';
        const ok = shader ? this.getShaderParameter(object, this.COMPILE_STATUS) : this.getProgramParameter(object, this.LINK_STATUS);
        if (ok) window.__qa[shader ? 'compiled' : 'linked']++;
        else window.__qa.failures.push(shader ? this.getShaderInfoLog(object) : this.getProgramInfoLog(object));
      };
    }
    const draw = proto.drawArraysInstanced;
    proto.drawArraysInstanced = function (...args) { window.__qa.instances = args[3]; return draw.apply(this, args); };
  });
  context.on('page', page => {
    page.on('pageerror', error => report.errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()); });
    page.on('response', response => { if (response.status() >= 400) report.failedRequests.push(`${response.status()} ${response.url()}`); });
  });
};
const ready = async page => {
  await page.waitForFunction(() => !!window.__undertow, null, { timeout: 20000 });
  await page.waitForTimeout(1300);
};
const shot = async (page, name) => {
  const file = path.join(out, name);
  await page.screenshot({ path: file }); report.screenshots.push(file);
};
const identityState = page => page.locator('#couple-identity').evaluate(node => {
  const css = getComputedStyle(node), rect = node.getBoundingClientRect();
  return { text: node.textContent.trim(), hidden: node.hidden, ariaHidden: node.getAttribute('aria-hidden'),
    opacity: Number(css.opacity), display: css.display, pointerEvents: css.pointerEvents,
    x: rect.x, y: rect.y, width: rect.width, height: rect.height,
    viewportWidth: innerWidth, viewportHeight: innerHeight,
    focusable: node.querySelectorAll('button,a[href],input,select,textarea,[tabindex]').length };
});
const identityAbsent = state => state.hidden || state.display === 'none' || state.opacity < 0.02;
const identityFits = state => state.x >= 0 && state.y >= 0
  && state.x + state.width <= state.viewportWidth + 1 && state.y + state.height <= state.viewportHeight + 1;

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await attach(context);
  const page = await context.newPage();
  await page.goto(url); await ready(page); await page.waitForTimeout(2200);
  const gpu = await page.evaluate(() => {
    const gl = document.querySelector('#stream').getContext('webgl2');
    return { ...window.__qa, version: gl.getParameter(gl.VERSION), renderer: gl.getParameter(gl.RENDERER),
      layers: gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS), floatTargets: !!gl.getExtension('EXT_color_buffer_float'), error: gl.getError() };
  });
  assert.equal(gpu.compiled, 12); assert.equal(gpu.linked, 6); assert.deepEqual(gpu.failures, []);
  assert.equal(gpu.error, 0); assert.equal(gpu.instances, 2400);
  check('WebGL 2, all shaders and programs, 2400 instanced fibres', gpu);
  assert.equal(await page.locator('#demo-notice').isVisible(), true);
  assert.equal(await page.evaluate(() => window.__undertow.stories.length), 2400);
  assert.equal(await page.evaluate(() => window.__undertow.couple), true);
  const homeIdentity = await identityState(page);
  assert.equal(identityAbsent(homeIdentity), false); assert.ok(homeIdentity.opacity > 0.9);
  assert.ok(homeIdentity.text.length > 3); assert.equal(homeIdentity.pointerEvents, 'none');
  assert.equal(homeIdentity.focusable, 0); assert.ok(identityFits(homeIdentity));
  const identityConfig = await page.evaluate(async () => {
    const { coupleDetails } = await import('./js/couple.js');
    const configured = coupleDetails(await (await fetch('./couple.json')).json());
    const element = document.getElementById('couple-identity');
    return { configured, names: [...element.querySelectorAll('[data-couple-name]')].map(node => node.textContent),
      subtitle: element.querySelector('[data-couple-subtitle]').textContent,
      date: element.querySelector('[data-couple-date]').textContent, dateHidden: element.querySelector('[data-couple-date]').hidden };
  });
  assert.deepEqual(identityConfig.names, identityConfig.configured.names);
  assert.equal(identityConfig.subtitle, identityConfig.configured.subtitle);
  assert.equal(identityConfig.date, identityConfig.configured.dateText);
  assert.equal(identityConfig.dateHidden, !identityConfig.configured.dateText);
  await shot(page, 'couple-desktop.png');
  check('Local couple inscription is visible at home, fits the viewport and leaves fibre input unobstructed', { ...homeIdentity, identityConfig });
  const heart = await page.evaluate(() => {
    const u = window.__undertow;
    const notch = u.projectFibre(1200, 14.8), tail = u.projectFibre(400, 2);
    return { shape: u.shape, notch: u.pickLine(notch.x, notch.y), tail: u.pickLine(tail.x, tail.y),
      centerTop: u.fib.heartTop[1200], lobeTop: u.fib.heartTop[600], tip: u.fib.heartBottom[1200],
      fullLength: [...u.fib.top].every(top => top === 15),
      fullFloor: [...u.fib.bottom].every(bottom => Math.abs(bottom - 1.05) < 0.0001) };
  });
  assert.equal(heart.shape, 'heart'); assert.ok(heart.notch >= 0); assert.ok(heart.tail >= 0);
  assert.equal(heart.fullLength, true); assert.equal(heart.fullFloor, true);
  assert.ok(heart.lobeTop > heart.centerTop + 1); assert.ok(heart.tip < 3);
  assert.equal(await page.evaluate(() => window.__undertow.fallingAt(1200).stage), 0,
    'the distant curtain has no falling-heart glyphs');
  check('Heart light field retains complete selectable fibres above and below it', heart);
  const surface = await page.evaluate(() => {
    const u = window.__undertow, points = [];
    // Sample actual visible fibres in each region. The giant curtain deliberately
    // extends beyond the viewport, so fixed world heights no longer cover it.
    for (const fx of [0.18, 0.36, 0.5, 0.64, 0.82]) for (const fy of [0.14, 0.45, 0.72]) {
      const target = { x: innerWidth * fx, y: innerHeight * fy };
      let candidate = null;
      for (let i = 0; i < u.fib.x0.length; i++) {
        const y = u.unproject(target.x, target.y, u.fib.depth[i]).y;
        if (y < u.fib.bottom[i] || y > u.fib.top[i]) continue;
        const screen = u.projectFibre(i, y);
        if (screen.x < 0 || screen.x > innerWidth || screen.y < 0 || screen.y > innerHeight) continue;
        const delta = Math.abs(screen.x - target.x);
        if (!candidate || delta < candidate.delta) candidate = { i, y, delta };
      }
      if (!candidate) continue;
      const { i, y } = candidate;
      const world = u.fibrePoint(i, y), screen = u.projectFibre(i, y);
      const back = u.unproject(screen.x, screen.y, world.z);
      const selected = u.pickLine(screen.x, screen.y);
      const selectedY = selected >= 0 ? u.unproject(screen.x, screen.y, u.fib.depth[selected]).y : null;
      const picked = selected >= 0 ? u.projectFibre(selected, selectedY) : null;
      const distance = 1.6 * innerHeight / (2 * Math.exp(u.cam.ls));
      const spacing = (u.fib.x0[2399] - u.fib.x0[0]) / 2399;
      const tolerance = selected >= 0 ? Math.max(10, spacing * 1.6 * innerHeight / (2 * (distance - u.fib.depth[selected])) * 0.6) : 10;
      points.push({ i, y, fx, fy, screenX: screen.x, screenY: screen.y, selected, roundTrip: Math.hypot(back.x - world.x, back.y - world.y),
        pickDistance: picked ? Math.hypot(picked.x - screen.x, picked.y - screen.y) : null, tolerance });
    }
    return { volume: u.volume, monument: u.monument, tide: u.tide, valley: u.valley,
      upperEdge: [...u.fib.top].map((top, i) => u.projectFibre(i, top).y)
        .sort((a, b) => a - b).filter((_, i) => i % 120 === 0),
      min: Math.min(...u.fib.depth), max: Math.max(...u.fib.depth), points };
  });
  assert.equal(surface.volume, true); assert.ok(surface.min < -2); assert.ok(surface.max > 0.5);
  assert.equal(surface.monument, true); assert.equal(surface.tide, true);
  assert.equal(surface.valley, true);
  assert.ok(surface.upperEdge.some(y => y < 0), 'the near side extends above the screen');
  assert.ok(surface.points.length >= 12, 'sample left, centre, right and upper/lower visible fibres');
  assert.ok(surface.points.some(p => p.fx < 0.25) && surface.points.some(p => p.fx > 0.75));
  for (const sample of surface.points) {
    assert.ok(sample.roundTrip < 0.000001, `projection round trip for ${sample.i}/${sample.y}`);
    assert.ok(sample.selected >= 0, `pick at ${sample.i}/${sample.y}`);
    assert.ok(sample.pickDistance <= sample.tolerance + 0.001, `pick remains on actual projected curve: ${JSON.stringify(sample)}`);
  }
  check('Giant framing, near/far layers and curved-fibre picking throughout the actual viewport', surface);
  const embracing = await page.evaluate(async () => {
    const { surfaceDepth } = await import('./js/surface.js');
    const u = window.__undertow, time = u.heartTime;
    const distance = 1.6 * innerHeight / (2 * Math.exp(u.cam.ls));
    const depths = [-11, 0, 11].map(x => ({ x,
      layers: [0.1, 0.5, 0.99].map(seed => surfaceDepth(x, seed, 24, time, distance, 1, 1, 1)) }));
    const floor = [400, 1200, 2000].map(i => ({ i,
      bottom: u.projectFibre(i, u.fib.bottom[i]).y,
      top: u.projectFibre(i, u.fib.top[i]).y }));
    return { depths, floor, visibleFloor: floor.filter(p => p.bottom > innerHeight * 0.5 && p.bottom < innerHeight * 0.9).length };
  });
  for (const side of [embracing.depths[0], embracing.depths[2]]) {
    assert.ok(side.layers[1] > embracing.depths[1].layers[1] + 3,
      'both wings approach the camera while the middle recedes');
  }
  for (const sample of embracing.depths) {
    assert.ok(sample.layers[0] < sample.layers[1] - 2.7 && sample.layers[1] < sample.layers[2] - 1.5,
      'front, main and far layers retain distinct actual geometry');
  }
  assert.ok(embracing.visibleFloor >= 1, 'the water reflection has visible room below the curtain');
  check('Embracing valley has two approaching wings, a recessed middle, three depth layers and a visible water stage', embracing);
  await page.waitForFunction(() => window.__undertow.heartTime >= 5, null, { timeout: 20000 });
  const gatheredHeart = await page.evaluate(async () => {
    const { valleyHeart } = await import('./js/valley.js');
    const u = window.__undertow;
    const positions = [[0, 8.3], [-2.2, 10.5], [2.2, 10.5], [6, 8.3], [0, 13.5], [0, 3]];
    return { time: u.heartTime, samples: positions.map(([x, y]) => ({ x, y,
      actual: u.valleyAt(x, y), expected: valleyHeart(x, y, u.heartTime) })),
      presence: [0, 6, 20, 23, 32].map(time => valleyHeart(0, 8.3, time)[2]) };
  });
  for (const sample of gatheredHeart.samples) {
    assert.deepEqual(sample.actual, sample.expected);
    assert.ok(sample.actual.every(value => value >= 0 && value <= 1));
  }
  assert.ok(gatheredHeart.samples.slice(0, 3).every(sample => sample.actual[0] > 0.95));
  assert.ok(gatheredHeart.samples.slice(3).every(sample => sample.actual[0] < 0.05));
  assert.ok(gatheredHeart.samples[0].actual[2] > 0.98, 'the actual production clock reaches the gathering peak');
  assert.ok(gatheredHeart.presence[1] > gatheredHeart.presence[0] + 0.5);
  assert.ok(gatheredHeart.presence[3] < 0.1 && gatheredHeart.presence[4] > 0.95,
    'the heart gradually releases and gathers again without changing the fibre geometry');
  await shot(page, 'valley-desktop.png');
  check('Central heart gathers inside complete fibres, includes both lobes and releases on the production clock', gatheredHeart);
  // Capture the actual production clock at three stages of one cloud's descent.
  // No test-only time setter or alternate rendering path is used.
  const tidePhases = [];
  for (const [time, name] of [[5, 'tide-upper.png'], [11, 'tide-middle.png'], [16, 'tide-landing.png']]) {
    await page.waitForFunction(target => window.__undertow.heartTime >= target, time, { timeout: 20000 });
    tidePhases.push(await page.evaluate(() => {
      const u = window.__undertow;
      return { time: u.heartTime, fields: [-6, 0, 6].flatMap(x => [1.05, 4, 8, 13].map(y => u.lightAt(x, y))) };
    }));
    await shot(page, name);
    if (time === 11) await shot(page, 'waterfall.png');
  }
  const gpuSurface = await page.evaluate(async () => {
    const { SURFACE_GLSL, surfaceDepth, silkOffset } = await import('./js/surface.js');
    const { AURORA_GLSL, auroraField } = await import('./js/aurora.js');
    const { HEART_GLOW_GLSL, heartDistance, heartStage, photoStage, heartFall } = await import('./js/heart-glow.js');
    const { DUET_GLSL, duetField } = await import('./js/duet.js');
    const { VALLEY_GLSL, valleyHeart } = await import('./js/valley.js');
    // An isolated tiny context exercises the production GLSL with real transform
    // feedback without disturbing the running waterfall's bindings or buffers.
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
    const gl = canvas.getContext('webgl2');
    if (!gl) throw new Error('No WebGL 2 context for GPU surface parity');
    const oldCases = [
      [-9, 0.1, 24, 0, 20, 1, 2, 15, 1, 0], [-6, 0.5, 24, 7, 20, 1, 8, 15, 1, 0],
      [0, 0.99, 24, 32, 20, 1, 14, 15, 1, 0], [6, 0.1, 24, 120, 9, 1, 1.05, 15, 1, 0],
      [9, 0.99, 24, 59, 3, 1, 8, 15, 0.4, 0], [0.5, 0.5, 24, 7.3, 0.02, 1, 12, 15, 0.001, 1],
      [1, 0.99, 24, 6, 20, 0, 7, 15, 1, 1], [3, 0.1, 24, 18, 20, 1, 15, 15, 1, 0],
      [-3, 0.5, 24, 60, 20, 1, 7, 15, 0, 0], [20, 0.99, 24, 4.5, 20, 0.5, 8, 15, 1, 1],
      [-9, 0.1, 24, 0, 20, 1, 2, 15, 1, 1], [-6, 0.5, 24, 7, 20, 1, 8, 15, 1, 1],
      [0, 0.99, 24, 32, 20, 1, 14, 15, 1, 1], [6, 0.1, 24, 120, 9, 1, 1.05, 15, 1, 1],
      [9, 0.99, 24, 59, 3, 1, 8, 15, 0.4, 1], [-9, 0.5, 18, 16, 0.001, 1, 8, 15, 0.001, 1],
      [-10, 0.5, 24, 5, 20, 1, 13, 15, 1, 1], [0, 0.5, 24, 11, 20, 1, 8, 15, 1, 1],
      [10, 0.5, 24, 16, 20, 1, 1.05, 15, 1, 1], [-7, 0.5, 24, -24, 20, 1, 4, 15, 1, 1],
      [4, 0.5, 24, 19.2, 20, 1, 9, 15, 1, 1], [16, 0.5, 24, 48, 20, 1, 0, 15, 1, 1],
    ];
    const cases = [...oldCases.map(sample => [...sample, 0]),
      [-11, 0.1, 24, 6, 20, 1, 8.3, 15, 1, 1, 1],
      [0, 0.5, 24, 6, 20, 1, 8.3, 15, 1, 1, 1],
      [11, 0.99, 24, 6, 20, 1, 8.3, 15, 1, 1, 1],
      [-2.2, 0.99, 24, 32, 20, 1, 10.5, 15, 1, 1, 1],
      [2.2, 0.1, 24, 32, 0.02, 1, 10.5, 15, 1, 1, 1],
      [0, 0.5, 24, 23, 0.1, 1, 3, 15, 0, 1, 0.5],
      [6, 0.5, 24, 12, 9, 0.5, 8.3, 15, 1, 1, 1],
    ];
    const expected = cases.flatMap(([x, seed, width, time, distance, amount, y, top, motion, monument, valley]) => {
      const fall = heartFall(seed, time), widthPx = Math.max(0, (x + 10) * 1.3);
      return [surfaceDepth(x, seed, width, time, distance, amount, monument, valley), silkOffset(x, y, top, time, motion, amount),
        ...auroraField(x, y, top, time, amount), heartDistance(x / 12, y / 15), heartStage(widthPx), photoStage(widthPx),
        fall.periodPx, fall.speedPx, fall.offsetPx, fall.sizePx, ...duetField(x, y, top, time), ...valleyHeart(x, y, time)];
    });
    const shaders = [], buffers = [];
    let program, vao, feedback;
    try {
      function compile(type, source) {
        const shader = gl.createShader(type); shaders.push(shader);
        gl.shaderSource(shader, source); gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        return shader;
      }
      const vertex = compile(gl.VERTEX_SHADER, `#version 300 es
precision highp float;
layout(location=0) in vec4 a;
layout(location=1) in vec4 b;
layout(location=2) in vec3 flags;
out vec4 result;
out vec3 glowResult;
out vec4 fallResult;
out vec3 duetResult;
out vec3 valleyResult;
${SURFACE_GLSL}
${AURORA_GLSL}
${HEART_GLOW_GLSL}
${DUET_GLSL}
${VALLEY_GLSL}
void main() {
  result = vec4(surfaceDepth(a.x, a.y, a.z, a.w, b.x, b.y, flags.y, flags.z), silkOffset(a.x, b.z, b.w, a.w, flags.x, b.y),
    auroraField(a.x, b.z, b.w, a.w, b.y));
  float widthPx = max(0.0, (a.x + 10.0) * 1.3);
  glowResult = vec3(heartDistance(vec2(a.x / 12.0, b.z / 15.0)), heartStage(widthPx), photoStage(widthPx));
  fallResult = heartFall(a.y, a.w);
  duetResult = duetField(a.x, b.z, b.w, a.w);
  valleyResult = valleyHeart(vec2(a.x, b.z), a.w);
  gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
}`);
      const fragment = compile(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
out vec4 color;
void main() { color = vec4(0.0); }`);
      program = gl.createProgram(); gl.attachShader(program, vertex); gl.attachShader(program, fragment);
      gl.transformFeedbackVaryings(program, ['result', 'glowResult', 'fallResult', 'duetResult', 'valleyResult'], gl.INTERLEAVED_ATTRIBS); gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program); vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const input = gl.createBuffer(), output = gl.createBuffer(); buffers.push(input, output);
      gl.bindBuffer(gl.ARRAY_BUFFER, input); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cases.flat()), gl.STATIC_DRAW);
      for (const [location, size, offset] of [[0, 4, 0], [1, 4, 16], [2, 3, 32]]) {
        gl.enableVertexAttribArray(location); gl.vertexAttribPointer(location, size, gl.FLOAT, false, 44, offset);
      }
      feedback = gl.createTransformFeedback(); gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, output); gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, expected.length * 4, gl.STREAM_READ);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, output);
      gl.enable(gl.RASTERIZER_DISCARD); gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, cases.length);
      gl.endTransformFeedback(); gl.disable(gl.RASTERIZER_DISCARD);
      const actual = new Float32Array(expected.length); gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, actual);
      return { samples: cases.length, maxError: Math.max(...actual.map((value, i) => Math.abs(value - expected[i]))), error: gl.getError() };
    } finally {
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null); gl.bindVertexArray(null);
      if (feedback) gl.deleteTransformFeedback(feedback);
      buffers.forEach(buffer => gl.deleteBuffer(buffer));
      if (vao) gl.deleteVertexArray(vao);
      if (program) gl.deleteProgram(program);
      shaders.forEach(shader => gl.deleteShader(shader));
    }
  });
  assert.equal(gpuSurface.error, 0); assert.ok(gpuSurface.maxError < 0.003);
  check('Production GLSL matches CPU valley depth, silk, aurora, heart SDF, zoom stages, falling hearts, crossing currents and gathering heart on the GPU', gpuSurface);
  const phase = await page.evaluate(() => [...window.__undertow.fib.flow.slice(0, 10)]);
  await page.waitForTimeout(400);
  assert.notDeepEqual(await page.evaluate(() => [...window.__undertow.fib.flow.slice(0, 10)]), phase);
  check('Continuous fibre flow; waterfall, floor reflection and Bloom screenshots at upper, middle and landing stages');
  const lightSample = () => page.evaluate(() => {
    const u = window.__undertow;
    return { time: u.heartTime, fields: [-6, 0, 6].flatMap(x => [3, 8, 13].map(y => u.lightAt(x, y))),
      duet: [-6, 0, 6].flatMap(x => [3, 8, 13].map(y => u.duetAt(x, y))) };
  });
  const lightBefore = tidePhases[0], lightAfter = tidePhases[2];
  assert.ok(lightAfter.time > lightBefore.time + 9);
  assert.ok(lightAfter.fields.some((field, i) => Math.abs(field[1] - lightBefore.fields[i][1]) > 0.02), 'the travelling tide changes visible regions over time');
  const tideCycle = await page.evaluate(async () => {
    const { auroraField } = await import('./js/aurora.js');
    const samples = Array.from({ length: 25 }, (_, time) => auroraField(0, 8, 15, time, 1)[1]);
    let floorPeak = 0, middlePeak = 0;
    const arrivals = [-10, 0, 10].map(x => {
      let peak = 0, at = 0;
      for (let time = 0; time < 24; time += 0.05) {
        const wave = auroraField(x, 7.5, 15, time, 1)[1];
        if (wave > peak) { peak = wave; at = time; }
        floorPeak = Math.max(floorPeak, auroraField(x, 1.05, 15, time, 1)[1]);
        middlePeak = Math.max(middlePeak, wave);
      }
      return at;
    });
    return { samples, floorPeak, middlePeak, arrivals };
  });
  assert.ok(Math.max(...tideCycle.samples) - Math.min(...tideCycle.samples) > 0.5);
  assert.ok(tideCycle.middlePeak > 0.5);
  assert.ok(tideCycle.floorPeak > 0.02 && tideCycle.floorPeak < tideCycle.middlePeak * 0.25);
  assert.ok(Math.max(...tideCycle.arrivals) - Math.min(...tideCycle.arrivals) > 2);
  check('Staggered descending clouds retain a bright middle and diffuse dim landing', { phases: tidePhases, ...tideCycle });
  const gazeAt = () => page.evaluate(() => {
    const u = window.__undertow, point = u.projectFibre(1200, 8);
    return { gaze: { ...u.spatialGaze }, point, picked: u.pickLine(point.x, point.y) };
  });
  await page.mouse.move(144, 480); await page.waitForTimeout(900);
  const gazeLeft = await gazeAt();
  await page.mouse.move(1296, 480); await page.waitForTimeout(900);
  const gazeRight = await gazeAt();
  assert.ok(gazeRight.gaze.x > gazeLeft.gaze.x + 0.05, 'idle pointer movement creates a smooth spatial gaze offset');
  const gazeTravel = Math.hypot(gazeRight.point.x - gazeLeft.point.x, gazeRight.point.y - gazeLeft.point.y);
  assert.ok(gazeTravel > 1 && gazeTravel < 60, 'parallax is visible and restrained');
  assert.ok(gazeLeft.picked >= 0 && gazeRight.picked >= 0, 'picking follows the camera used to draw the fibres');
  await page.mouse.move(720, 480); await page.waitForTimeout(1500);
  const gazeCenter = await gazeAt();
  assert.ok(Math.abs(gazeCenter.gaze.x) < 0.01 && Math.abs(gazeCenter.gaze.y) < 0.01,
    'returning the pointer to the center releases the gaze offset');
  check('Pointer gaze gives reversible restrained parallax while projected fibres remain selectable', { gazeLeft, gazeRight, gazeCenter, gazeTravel });
  await page.waitForFunction(() => window.__undertow.heartTime >= 20, null, { timeout: 20000 });
  await shot(page, 'valley-twilight.png');
  const frameTimes = await page.evaluate(() => new Promise(resolve => {
    const times = []; let last = performance.now();
    function tick(now) { times.push(now - last); last = now; if (times.length < 45) requestAnimationFrame(tick); else resolve(times.slice(1)); }
    requestAnimationFrame(tick);
  }));
  report.frameTiming = { samples: frameTimes.length, averageMs: frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length };
  const touchOrigin = await page.evaluate(() => {
    const u = window.__undertow;
    return { ...u.hover, clock: u.heartTime,
      bottom: u.fib.bottom[u.hover.line], top: u.fib.top[u.hover.line] };
  });
  assert.ok(touchOrigin.line >= 0 && Number.isFinite(touchOrigin.origin) && Number.isFinite(touchOrigin.started));
  assert.ok(touchOrigin.origin >= touchOrigin.bottom && touchOrigin.origin <= touchOrigin.top,
    'the hand echo starts at a real touched height on the selected fibre');
  assert.ok(touchOrigin.started >= 0 && touchOrigin.started <= touchOrigin.clock,
    'the hand echo starts on the same pausable clock as the falling light');
  await page.keyboard.press('Space'); await page.waitForTimeout(3300);
  const paused = await page.evaluate(() => window.__undertow.fib.flow[0]);
  const breathPaused = await page.evaluate(() => window.__undertow.heartTime);
  const depthPaused = await page.evaluate(() => [...window.__undertow.fib.depth]);
  const lightPaused = await lightSample();
  const echoPaused = await page.evaluate(() => window.__undertow.heartTime - window.__undertow.hover.started);
  await page.waitForTimeout(400);
  assert.ok(Math.abs(await page.evaluate(() => window.__undertow.fib.flow[0]) - paused) < 0.003);
  assert.equal(await page.evaluate(() => window.__undertow.heartTime), breathPaused);
  assert.deepEqual(await page.evaluate(() => [...window.__undertow.fib.depth]), depthPaused);
  assert.deepEqual(await lightSample(), lightPaused);
  assert.equal(await page.evaluate(() => window.__undertow.heartTime - window.__undertow.hover.started), echoPaused,
    'the downward hand echo also holds its age while Space is paused');
  await page.keyboard.press('Space'); await page.waitForTimeout(150);
  assert.ok(await page.evaluate(() => window.__undertow.heartTime) > breathPaused);
  check('Space pauses and resumes fibre flow, breathing, surface depth, aurora tide, couple currents and the touched-fibre echo', { touchOrigin, echoPaused });
  await page.mouse.move(720, 450);
  const beforeZoom = await page.evaluate(() => window.__undertow.cam.ls);
  await page.mouse.wheel(0, -900); await page.waitForTimeout(1200);
  assert.ok(await page.evaluate(() => window.__undertow.cam.ls) > beforeZoom + 1);
  for (let n = 0; n < 8; n++) await page.keyboard.press('+');
  await page.waitForTimeout(1600);
  assert.ok(await page.evaluate(() => window.__undertow.slot * Math.exp(window.__undertow.cam.ls)) > 100);
  const closeIdentity = await identityState(page);
  assert.ok(identityAbsent(closeIdentity), 'the inscription fades out before enlarged photographs');
  await shot(page, 'zoom-photos.png'); check('Wheel and keyboard zoom reveal photo-sized fibres');
  await page.evaluate(() => {
    const u = window.__undertow;
    u.zoomBy(Math.log(4 / (u.slot / 1.9)) - u.cam.lsT, innerWidth / 2, innerHeight / 2);
  });
  await page.mouse.move(1, 1); await page.waitForTimeout(1700);
  const glowHearts = await page.evaluate(async () => {
    const { heartFall, heartStage, photoStage } = await import('./js/heart-glow.js');
    const u = window.__undertow;
    // Independently reconstruct the production screen-space descent. The
    // glyphs appear before photos, rather than in gaps between visible photos.
    window.__qaFallingHeart = (i, cycle) => {
      const distance = 1.6 * innerHeight / (2 * Math.exp(u.cam.ls));
      const ppu = 1.6 * innerHeight / (2 * (distance - u.fib.depth[i]));
      const fall = heartFall(u.fib.seed[i], u.heartTime);
      const worldY = u.fib.top[i] - (cycle * fall.periodPx - fall.offsetPx) / ppu;
      const diagnostic = u.fallingAt(i, cycle), widthPx = u.slot / 1.9 * ppu;
      return { ...diagnostic, i, cycle, ppu,
        diagnosticError: Math.max(Math.abs(diagnostic.worldY - worldY),
          Math.abs(diagnostic.stage - heartStage(widthPx)), Math.abs(diagnostic.photoStage - photoStage(widthPx)),
          Math.abs(diagnostic.periodPx - fall.periodPx), Math.abs(diagnostic.speedPx - fall.speedPx),
          Math.abs(diagnostic.sizePx - fall.sizePx)) };
    };
    const visible = [];
    for (let i = 0; i < u.fib.x0.length; i++) {
      if (i === u.hover.line) continue;
      const distance = 1.6 * innerHeight / (2 * Math.exp(u.cam.ls));
      const ppu = 1.6 * innerHeight / (2 * (distance - u.fib.depth[i]));
      const fall = heartFall(u.fib.seed[i], u.heartTime);
      const near = Math.round(((u.fib.top[i] - u.cam.y) * ppu + fall.offsetPx) / fall.periodPx);
      for (let cycle = near - 4; cycle <= near + 4; cycle++) {
        const glyph = window.__qaFallingHeart(i, cycle);
        if (glyph.visible && glyph.x > 70 && glyph.x < innerWidth - 70 && glyph.y > 100 && glyph.y < innerHeight - 100)
          visible.push(glyph);
      }
    }
    return { enabled: u.glowHearts, visible };
  });
  assert.equal(glowHearts.enabled, true);
  assert.ok(new Set(glowHearts.visible.map(m => m.i)).size >= 4, 'several early-zoom threads have complete falling luminous hearts');
  for (const heart of glowHearts.visible) {
    assert.ok(heart.photoWidthPx > 3 && heart.photoWidthPx < 5);
    assert.ok(heart.stage > 0.8, 'the early zoom stage displays the falling hearts');
    assert.equal(heart.photoStage, 0, 'photo frames and photograph fills have not appeared yet');
    assert.ok(heart.sizePx >= 8 && heart.sizePx <= 12, 'the glowing glyph remains legible at early zoom');
    assert.ok(heart.diagnosticError < 0.000001);
  }
  const movingHeart = glowHearts.visible[Math.floor(glowHearts.visible.length / 2)];
  await page.waitForTimeout(450);
  const heartMoved = await page.evaluate(({ i, cycle }) => window.__qaFallingHeart(i, cycle), movingHeart);
  const descentPx = (heartMoved.y - movingHeart.y + movingHeart.periodPx) % movingHeart.periodPx;
  const expectedDescent = (heartMoved.clock - movingHeart.clock) * movingHeart.speedPx;
  assert.ok(descentPx > 8, 'the luminous heart visibly falls down the thread');
  assert.ok(Math.abs(descentPx - expectedDescent) < 3, 'descent follows the production pausable clock');
  await page.keyboard.press('Space'); await page.waitForTimeout(3300);
  const heldHeart = await page.evaluate(({ i, cycle }) => window.__qaFallingHeart(i, cycle), movingHeart);
  await page.waitForTimeout(400);
  const heldAfter = await page.evaluate(({ i, cycle }) => window.__qaFallingHeart(i, cycle), movingHeart);
  assert.equal(heldAfter.clock, heldHeart.clock);
  assert.ok(Math.abs(heldAfter.y - heldHeart.y) < 0.3, 'Space holds the falling heart in place');
  await shot(page, 'falling-hearts-early.png');
  check('Early zoom shows falling luminous hearts before photo frames; descent and Space remain synchronized',
    { visibleHearts: glowHearts.visible.length, visibleThreads: new Set(glowHearts.visible.map(m => m.i)).size,
      samples: glowHearts.visible.slice(0, 12), travelPixels: descentPx, expectedTravelPixels: expectedDescent,
      pausedTravelPixels: Math.abs(heldAfter.y - heldHeart.y) });
  await page.keyboard.press('Space'); await page.waitForTimeout(150);
  for (let n = 0; n < 12; n++) await page.keyboard.press('+');
  await page.waitForTimeout(1800);
  const nearPlane = await page.evaluate(() => {
    const u = window.__undertow, distance = 1.6 * innerHeight / (2 * Math.exp(u.cam.ls));
    const glyph = u.fallingAt(1200);
    return { distance, front: Math.max(...u.fib.depth), scaleError: Math.abs(u.cam.ls - u.LS_MAX()),
      heartStage: glyph.stage, photoStage: glyph.photoStage };
  });
  assert.ok(nearPlane.scaleError < 0.005); assert.ok(nearPlane.front < nearPlane.distance * 0.25);
  assert.equal(nearPlane.heartStage, 0, 'falling hearts fade out when photos are enlarged');
  assert.equal(nearPlane.photoStage, 1, 'close-up photos retain their full display');
  const closePoint = await page.evaluate(() => {
    const u = window.__undertow, x = innerWidth / 2, y = innerHeight / 2;
    const i = u.pickLine(x, y);
    if (i < 0) return null;
    return u.projectFibre(i, u.unproject(x, y, u.fib.depth[i]).y);
  });
  assert.ok(closePoint, 'a close-up fibre is selectable');
  await page.evaluate(() => document.addEventListener('pointerup', event => {
    const u = window.__undertow, i = u.pickLine(event.clientX, event.clientY);
    const y = u.unproject(event.clientX, event.clientY, u.fib.depth[i]).y;
    window.__qaSelectedChapter = { i, y, expected: `#/story/${encodeURIComponent(u.stories[i].id)}/${u.chapterAt(i, y) + 1}` };
  }, { capture: true, once: true }));
  await page.mouse.click(closePoint.x, closePoint.y); await page.waitForSelector('#story.unfolded');
  assert.equal(await page.evaluate(() => location.hash), await page.evaluate(() => window.__qaSelectedChapter.expected));
  check('Maximum zoom keeps front layers safe and photo clicks select the depth-correct chapter', nearPlane);
  await page.keyboard.press('Escape'); await page.locator('#story').waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape'); await page.waitForTimeout(1800);
  const point = await page.evaluate(() => { const u = window.__undertow; return u.projectFibre(1200, (u.fib.top[1200] + u.fib.bottom[1200]) / 2); });
  await page.mouse.move(point.x, point.y); await page.waitForTimeout(250);
  assert.ok(await page.evaluate(() => window.__undertow.hover.line) >= 0);
  await page.mouse.click(point.x, point.y);
  await page.waitForSelector('#story.unfolded'); await page.waitForTimeout(1600);
  assert.match(await page.evaluate(() => location.hash), /^#\/story\//);
  const storyIdentity = await identityState(page);
  assert.ok(identityAbsent(storyIdentity), 'the inscription stays hidden in the story');
  check('Couple inscription fades away at close zoom and remains hidden while a story is open', { closeIdentity, storyIdentity });
  check('Mouse hover selects a fibre; click unfolds its story');
  await page.keyboard.press('Space');
  const imagePoint = await page.locator('.shot').evaluateAll(buttons => {
    const button = buttons.find(b => { const r = b.getBoundingClientRect(); return r.top > 130 && r.bottom < innerHeight - 80; });
    if (!button) return null;
    const r = button.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  assert.ok(imagePoint, 'a complete photograph is visible');
  await page.mouse.click(imagePoint.x, imagePoint.y); await page.waitForSelector('.lightbox.on');
  assert.ok(await page.locator('.lightbox img').evaluate(img => img.complete && img.naturalWidth > 0));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape'); await page.waitForTimeout(500);
  assert.equal(await page.locator('.lightbox').isVisible(), false);
  check('Story images decode, open at full size, navigate and close');
  const transform = await page.locator('.item').first().getAttribute('style');
  await page.mouse.move(720, 480); await page.mouse.wheel(0, 250); await page.waitForTimeout(500);
  assert.notEqual(await page.locator('.item').first().getAttribute('style'), transform);
  await shot(page, 'story.png'); check('Story wheel scrolling and vertical photo flow');
  const storyHash = await page.evaluate(() => location.hash);
  await page.locator('.story-side.next').click(); await page.waitForTimeout(1100);
  assert.notEqual(await page.evaluate(() => location.hash), storyHash);
  await page.locator('.story-side.prev').click(); await page.waitForTimeout(1100);
  assert.equal(await page.evaluate(() => location.hash), storyHash);
  check('Previous and next story buttons receive clicks');
  await page.locator('.story-back').click(); await page.locator('#story').waitFor({ state: 'hidden' });
  await page.goForward(); await page.waitForSelector('#story.unfolded');
  await page.goBack(); await page.locator('#story').waitFor({ state: 'hidden' }); check('Return to waterfall and browser back/forward history');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
  await page.waitForSelector('#story.unfolded');
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.querySelector('#story').contains(document.activeElement)));
  await page.keyboard.press('Escape'); await page.locator('#story').waitFor({ state: 'hidden' }); check('Keyboard thread navigation, opening, Tab focus and Escape');
  await page.goto(`${url}#/story/my-college/1`); await ready(page); await page.waitForSelector('#story.unfolded');
  assert.match(await page.locator('#story-title').textContent(), /我的大学生活/);
  assert.deepEqual(await page.evaluate(() => window.__undertow.stories[1200].chapters.map(c => c.photo)),
    ['local-test-01', 'local-test-02', 'local-test-03', 'local-test-04', 'local-test-05']);
  await page.evaluate(() => { location.hash = '#/story/%'; });
  await page.locator('#story').waitFor({ state: 'hidden' }); check('Authored deep link, stable chapter order, malformed URL recovery');
  await page.setViewportSize({ width: 1100, height: 700 }); await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.querySelector('#stream').getContext('webgl2').getError()), 0);
  check('Resize recreates valid render targets');
  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await attach(touchContext);
  const mobile = await touchContext.newPage(); await mobile.goto(url); await ready(mobile);
  await mobile.waitForFunction(() => window.__undertow.heartTime >= 5, null, { timeout: 20000 });
  await shot(mobile, 'mobile-waterfall.png'); await shot(mobile, 'valley-mobile.png');
  const mobileIdentity = await identityState(mobile);
  assert.equal(identityAbsent(mobileIdentity), false); assert.ok(identityFits(mobileIdentity));
  assert.equal(mobileIdentity.pointerEvents, 'none');
  const mobileNotice = await mobile.locator('#demo-notice').boundingBox();
  assert.ok(!mobileNotice || mobileIdentity.y + mobileIdentity.height <= mobileNotice.y
    || mobileIdentity.y >= mobileNotice.y + mobileNotice.height
    || mobileIdentity.x + mobileIdentity.width <= mobileNotice.x
    || mobileIdentity.x >= mobileNotice.x + mobileNotice.width, 'the inscription does not overlap the local-test label');
  await shot(mobile, 'couple-mobile.png');
  check('Mobile couple inscription fits narrow screens without overlapping the local-test notice', mobileIdentity);
  await mobile.waitForFunction(() => window.__undertow.heartTime >= 20, null, { timeout: 20000 });
  await shot(mobile, 'valley-mobile-twilight.png');
  const cdp = await touchContext.newCDPSession(mobile);
  const initial = await mobile.evaluate(() => window.__undertow.cam.ls);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ ...p, id, radiusX: 4, radiusY: 4 })) });
  await touch('touchStart', [{ x: 160, y: 400 }, { x: 230, y: 400 }]);
  await touch('touchMove', [{ x: 95, y: 400 }, { x: 295, y: 400 }]);
  await touch('touchEnd', []); await mobile.waitForTimeout(900);
  assert.ok(await mobile.evaluate(() => window.__undertow.cam.ls) > initial + 0.5);
  const cameraX = await mobile.evaluate(() => window.__undertow.cam.x);
  await touch('touchStart', [{ x: 195, y: 400 }]);
  await touch('touchMove', [{ x: 250, y: 425 }]); await mobile.waitForTimeout(100);
  await touch('touchEnd', []); await mobile.waitForTimeout(250);
  assert.notEqual(await mobile.evaluate(() => window.__undertow.cam.x), cameraX);
  await mobile.keyboard.press('Escape'); await mobile.waitForTimeout(1600);
  const tp = await mobile.evaluate(() => { const u = window.__undertow; return u.projectFibre(1200, (u.fib.top[1200] + u.fib.bottom[1200]) / 2); });
  for (let n = 0; n < 3 && !await mobile.locator('#story').isVisible(); n++) {
    await mobile.touchscreen.tap(tp.x, tp.y); await mobile.waitForTimeout(350);
  }
  await mobile.waitForSelector('#story.unfolded'); await mobile.waitForTimeout(1000);
  const mobileBefore = await mobile.locator('.item').first().getAttribute('style');
  await touch('touchStart', [{ x: 195, y: 550 }]);
  await touch('touchMove', [{ x: 195, y: 300 }]); await touch('touchEnd', []);
  await mobile.waitForTimeout(300);
  assert.notEqual(await mobile.locator('.item').first().getAttribute('style'), mobileBefore);
  await shot(mobile, 'mobile-story.png'); check('Touch pinch, pan, fibre tap and story drag (emulated mobile)');
  await mobile.setViewportSize({ width: 2560, height: 1440 });
  await mobile.keyboard.press('Escape'); await mobile.waitForTimeout(1200);
  const renderSize = await mobile.locator('#stream').evaluate(c => [c.width, c.height]);
  assert.ok(renderSize[0] * renderSize[1] <= 3840 * 2160 + 5000);
  check('High-DPI render pixel budget', renderSize);
  await touchContext.close();
  const reducedContext = await browser.newContext({ reducedMotion: 'reduce' });
  await attach(reducedContext);
  const reduced = await reducedContext.newPage(); await reduced.goto(url); await ready(reduced);
  assert.equal(await reduced.evaluate(() => window.__undertow.heartTime), 0);
  const reducedDepth = await reduced.evaluate(() => [...window.__undertow.fib.depth]);
  const reducedLight = await reduced.evaluate(() => window.__undertow.lightAt(0, 8));
  const reducedDuet = await reduced.evaluate(() => window.__undertow.duetAt(0, 8));
  await reduced.waitForTimeout(250);
  assert.equal(await reduced.evaluate(() => window.__undertow.heartTime), 0);
  assert.deepEqual(await reduced.evaluate(() => [...window.__undertow.fib.depth]), reducedDepth);
  assert.deepEqual(await reduced.evaluate(() => window.__undertow.lightAt(0, 8)), reducedLight);
  assert.deepEqual(await reduced.evaluate(() => window.__undertow.duetAt(0, 8)), reducedDuet);
  await reduced.evaluate(() => {
    const u = window.__undertow;
    u.zoomBy(Math.log(4 / (u.slot / 1.9)) - u.cam.lsT, innerWidth / 2, innerHeight / 2);
  });
  await reduced.waitForTimeout(3300);
  const reducedCycle = await reduced.evaluate(async () => {
    const u = window.__undertow, i = 1200, { heartFall } = await import('./js/heart-glow.js');
    const distance = 1.6 * innerHeight / (2 * Math.exp(u.cam.ls));
    const ppu = 1.6 * innerHeight / (2 * (distance - u.fib.depth[i]));
    const fall = heartFall(u.fib.seed[i], u.heartTime);
    return Math.round(((u.fib.top[i] - u.cam.y) * ppu + fall.offsetPx) / fall.periodPx);
  });
  const reducedHeart = await reduced.evaluate(cycle => window.__undertow.fallingAt(1200, cycle), reducedCycle);
  assert.ok(reducedHeart.stage > 0.8); assert.equal(reducedHeart.photoStage, 0);
  await reduced.waitForTimeout(400);
  const reducedHeartAfter = await reduced.evaluate(cycle => window.__undertow.fallingAt(1200, cycle), reducedCycle);
  assert.equal(reducedHeartAfter.clock, reducedHeart.clock);
  assert.equal(reducedHeartAfter.periodPx, reducedHeart.periodPx);
  assert.equal(reducedHeartAfter.sizePx, reducedHeart.sizePx);
  assert.ok(Math.abs(reducedHeartAfter.y - reducedHeart.y) < 0.5, 'the heart remains still after camera damping settles');
  await reducedContext.close(); check('Reduced-motion preference freezes added breathing, depth, tide, couple currents and early-zoom falling hearts');
  const uncoupled = await context.newPage();
  await uncoupled.goto(new URL('?demo=1&couple=off&capture=1', base).href); await ready(uncoupled);
  assert.equal(await uncoupled.evaluate(() => window.__undertow.couple), false);
  assert.equal(await uncoupled.evaluate(() => window.__undertow.monument), true);
  assert.equal(await uncoupled.evaluate(() => window.__undertow.tide), true);
  assert.equal(await uncoupled.evaluate(() => window.__undertow.valley), false);
  assert.ok(identityAbsent(await identityState(uncoupled)));
  assert.equal(await uncoupled.evaluate(() => document.querySelector('#stream').getContext('webgl2').getError()), 0);
  await uncoupled.waitForTimeout(2200); await shot(uncoupled, 'couple-off.png');
  await uncoupled.close(); check('Couple-off comparison retains the giant curtain and tide with its inscription disabled');
  const galaxy = await context.newPage();
  await galaxy.goto(new URL('?demo=1&scene=galaxy&capture=1', base).href); await ready(galaxy);
  assert.equal(await galaxy.evaluate(() => window.__undertow.valley), false);
  assert.equal(await galaxy.evaluate(() => window.__undertow.monument), true);
  assert.equal(await galaxy.evaluate(() => window.__undertow.tide), true);
  const galaxyDepth = await galaxy.evaluate(async () => {
    const { surfaceDepth } = await import('./js/surface.js');
    const u = window.__undertow, distance = 1.6 * innerHeight / (2 * Math.exp(u.cam.ls));
    return [-10, 10].map(x => surfaceDepth(x, 0.5, 24, u.heartTime, distance, 1, 1));
  });
  assert.ok(galaxyDepth[1] > galaxyDepth[0] + 4, 'the former galaxy retains its asymmetric depth');
  assert.equal(await galaxy.evaluate(() => document.querySelector('#stream').getContext('webgl2').getError()), 0);
  await galaxy.waitForFunction(() => window.__undertow.heartTime >= 5, null, { timeout: 20000 });
  await shot(galaxy, 'previous-galaxy.png'); await galaxy.close();
  check('Previous galaxy composition remains available with its original asymmetric depth and travelling tide', { depth: galaxyDepth });
  const still = await context.newPage();
  await still.goto(new URL('?demo=1&tide=off&capture=1', base).href); await ready(still);
  assert.equal(await still.evaluate(() => window.__undertow.monument), true);
  assert.equal(await still.evaluate(() => window.__undertow.tide), false);
  assert.equal(await still.evaluate(() => window.__undertow.lightAt(0, 8)[1]), 0);
  await still.waitForTimeout(350);
  assert.equal(await still.evaluate(() => window.__undertow.lightAt(0, 8)[1]), 0);
  assert.equal(await still.evaluate(() => document.querySelector('#stream').getContext('webgl2').getError()), 0);
  // Match the landing capture's mature intro and geometry clock; an early intro
  // screenshot hides the bottom and cannot serve as a floor comparison.
  await still.waitForFunction(() => window.__undertow.heartTime >= 16, null, { timeout: 20000 });
  await shot(still, 'tide-off.png'); await still.close(); check('Tide-off comparison retains giant framing and disables the travelling swell');
  const previous = await context.newPage();
  await previous.goto(new URL('?demo=1&scene=volume&capture=1', base).href); await ready(previous);
  assert.equal(await previous.evaluate(() => window.__undertow.volume), true);
  assert.equal(await previous.evaluate(() => window.__undertow.monument), false);
  assert.equal(await previous.evaluate(() => window.__undertow.tide), false);
  assert.equal(await previous.evaluate(() => document.querySelector('#stream').getContext('webgl2').getError()), 0);
  await shot(previous, 'previous-volume.png'); await previous.close(); check('Previous spatial waterfall remains available as a comparison');
  const flat = await context.newPage();
  await flat.goto(new URL('?demo=1&depth=flat&capture=1', base).href); await ready(flat);
  assert.equal(await flat.evaluate(() => window.__undertow.volume), false);
  assert.equal(await flat.evaluate(() => [...window.__undertow.fib.depth].every(depth => depth === 0)), true);
  assert.equal(await flat.evaluate(() => document.querySelector('#stream').getContext('webgl2').getError()), 0);
  await shot(flat, 'flat-heart.png'); await flat.close(); check('Flat heart comparison disables depth and remains free of GPU errors');
  const original = await context.newPage();
  await original.goto(new URL('?demo=1&shape=curtain&capture=1', base).href); await ready(original);
  assert.equal(await original.evaluate(() => window.__undertow.shape), 'curtain');
  assert.equal(await original.evaluate(() => window.__undertow.volume), false);
  assert.equal(await original.evaluate(() => window.__undertow.glowHearts), false);
  assert.equal(await original.evaluate(() => window.__undertow.fallingAt(1200).visible), false);
  assert.equal(await original.evaluate(() => document.querySelector('#stream').getContext('webgl2').getError()), 0);
  await shot(original, 'original-curtain.png');
  await original.evaluate(() => {
    const u = window.__undertow;
    u.zoomBy(Math.log(4 / (u.slot / 1.9)) - u.cam.lsT, innerWidth / 2, innerHeight / 2);
  });
  await original.waitForTimeout(1700);
  assert.equal(await original.evaluate(() => window.__undertow.fallingAt(1200, 5).visible), false);
  await original.close(); check('Original curtain comparison still renders without GPU errors or added heart glyphs');
  await page.evaluate(() => { const gl = document.querySelector('#stream').getContext('webgl2'); window.__qaLostContext = gl.getExtension('WEBGL_lose_context'); window.__qaLostContext.loseContext(); });
  await page.waitForFunction(() => !document.querySelector('#error').hidden);
  assert.match(await page.locator('#error').textContent(), /context|graphics|GPU/i);
  await page.evaluate(() => window.__qaLostContext.restoreContext());
  await page.waitForFunction(() => document.querySelector('#error').textContent.includes('available again'));
  await Promise.all([page.waitForEvent('load'), page.locator('#reload-renderer').click()]);
  await ready(page); check('Context loss shows recovery guidance; Reload rebuilds the renderer');
  assert.deepEqual(report.errors, []); assert.deepEqual(report.consoleErrors, []); assert.deepEqual(report.failedRequests, []);
  report.passed = true;
} catch (error) {
  report.passed = false; report.failure = error.stack; console.error(error);
  process.exitCode = 1;
} finally {
  await writeFile(path.join(out, 'browser-report.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
