import test from 'node:test';
import assert from 'node:assert/strict';
import { createGLHelpers } from '../dist/js/gl.js';
import { loadTextures } from '../dist/js/photos.js';

const savedMatchMedia = globalThis.matchMedia;
globalThis.matchMedia = () => ({ matches: false });
const { StoryView } = await import('../dist/js/story.js');
if (savedMatchMedia === undefined) delete globalThis.matchMedia;
else globalThis.matchMedia = savedMatchMedia;

function restoreGlobal(t, name, value) {
  const original = globalThis[name];
  globalThis[name] = value;
  t.after(() => { if (original === undefined) delete globalThis[name]; else globalThis[name] = original; });
}

function fakeGL() {
  let serial = 0;
  const deleted = { shaders: [], programs: [], textures: [], framebuffers: [] };
  const gl = {
    deleted, uploaded: 0, NO_ERROR: 0, FRAMEBUFFER_COMPLETE: 99,
    COMPILE_STATUS: 1, LINK_STATUS: 2, ACTIVE_UNIFORMS: 3, VERTEX_SHADER: 4, FRAGMENT_SHADER: 5,
    MAX_ARRAY_TEXTURE_LAYERS: 6, MAX_TEXTURE_SIZE: 7,
    getExtension() { return {}; },
    getParameter(key) { return key === gl.MAX_ARRAY_TEXTURE_LAYERS ? 256 : 4096; },
    createShader() { return { id: ++serial }; }, shaderSource() {}, compileShader() {},
    getShaderParameter() { return true; }, getShaderInfoLog() { return 'test compile error'; },
    deleteShader(shader) { deleted.shaders.push(shader); },
    createProgram() { return { id: ++serial }; }, attachShader() {}, linkProgram() {},
    getProgramParameter(program, name) { return name === gl.ACTIVE_UNIFORMS ? 0 : false; },
    getProgramInfoLog() { return 'test link error'; }, deleteProgram(program) { deleted.programs.push(program); },
    createTexture() { return { id: ++serial }; }, bindTexture() {}, texImage2D() {}, texParameteri() {},
    texStorage3D() {}, texSubImage3D() { gl.uploaded++; }, generateMipmap() {},
    deleteTexture(texture) { deleted.textures.push(texture); },
    createFramebuffer() { return { id: ++serial }; }, bindFramebuffer() {}, framebufferTexture2D() {},
    checkFramebufferStatus() { return 17; }, getError() { return gl.NO_ERROR; },
    deleteFramebuffer(framebuffer) { deleted.framebuffers.push(framebuffer); },
  };
  return gl;
}

test('malformed and trailing story routes close safely; valid chapters keep their order', t => {
  const location = { hash: '' };
  restoreGlobal(t, 'location', location);
  let hidden = 0, shown;
  const view = {
    stories: [{ id: 'my-story', chapters: [{}, {}] }],
    hide() { hidden++; }, show(...args) { shown = args; },
  };
  for (const hash of ['#/story/%', '#/story/my-story/1/extra', '#/story/unknown']) {
    location.hash = hash;
    assert.doesNotThrow(() => StoryView.prototype.route.call(view));
  }
  assert.equal(hidden, 3);
  location.hash = '#/story/my-story/2'; StoryView.prototype.route.call(view);
  assert.deepEqual(shown, [0, 1]);
  location.hash = '#/story/my-story/0'; StoryView.prototype.route.call(view);
  assert.deepEqual(shown, [0, null]);
});

test('a failed link releases both compiled shaders and its program', () => {
  const gl = fakeGL();
  assert.throws(() => createGLHelpers(gl).program('vertex', 'fragment'), /test link error/);
  assert.equal(gl.deleted.shaders.length, 2);
  assert.equal(gl.deleted.programs.length, 1);
});

test('a failed fragment compile also releases the earlier vertex shader and program', () => {
  const gl = fakeGL(); let compiled = 0;
  gl.getShaderParameter = () => ++compiled === 1;
  assert.throws(() => createGLHelpers(gl).program('vertex', 'fragment'), /test compile error/);
  assert.equal(gl.deleted.shaders.length, 2);
  assert.equal(gl.deleted.programs.length, 1);
});

test('an incomplete render target releases its framebuffer and texture', () => {
  const gl = fakeGL();
  assert.throws(() => createGLHelpers(gl).target(20, 20), /render target is unavailable/);
  assert.equal(gl.deleted.textures.length, 1);
  assert.equal(gl.deleted.framebuffers.length, 1);
});

function photoEnvironment(t) {
  const state = { active: 0, peak: 0 };
  restoreGlobal(t, 'Image', class {
    set src(value) {
      this.naturalWidth = 800; this.naturalHeight = 600;
      state.active++; state.peak = Math.max(state.peak, state.active);
      setTimeout(() => { state.active--; value === 'missing' ? this.onerror() : this.onload(); }, 2);
    }
    removeAttribute() {}
  });
  const pixels = new Uint8ClampedArray(256).fill(128);
  restoreGlobal(t, 'document', {
    createElement() { return { getContext() { return {
      clearRect() {}, drawImage() {}, getImageData() { return { data: pixels }; },
    }; } }; },
  });
  return state;
}

test('photo loading bounds concurrent decodes and uploads every successful layer', async t => {
  const state = photoEnvironment(t), gl = fakeGL();
  const photos = Array.from({ length: 5 }, (_, i) => ({ src: `photo-${i}` }));
  let progress;
  await loadTextures(gl, photos, value => { progress = value; });
  assert.equal(gl.uploaded, 5); assert.equal(gl.deleted.textures.length, 0);
  assert.equal(progress, 1); assert.equal(state.peak, 2); assert.equal(photos[0].aspect, 4 / 3);
});

test('a missing photo waits for in-flight decodes before releasing the array', async t => {
  const state = photoEnvironment(t), gl = fakeGL();
  gl.deleteTexture = texture => { assert.equal(state.active, 0); gl.deleted.textures.push(texture); };
  await assert.rejects(loadTextures(gl, [{ src: 'missing' }, { src: 'photo' }]), /Could not load photo.*not a shader error/);
  assert.equal(gl.deleted.textures.length, 1);
  assert.equal(gl.uploaded, 0);
});

test('GPU allocation errors release the photo array before surfacing an actionable message', async () => {
  const gl = fakeGL(); gl.getError = () => 1285;
  await assert.rejects(loadTextures(gl, [{ src: 'photo' }]), /Photo texture upload failed/);
  assert.equal(gl.deleted.textures.length, 1);
});

test('oversized catalogs are rejected before allocating a texture array', async () => {
  const gl = fakeGL(); let allocations = 0;
  gl.createTexture = () => { allocations++; return {}; };
  await assert.rejects(loadTextures(gl, Array.from({ length: 193 }, () => ({ src: 'photo' }))), /at most 192/);
  assert.equal(allocations, 0);
});
