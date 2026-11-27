export function createGLHelpers(gl) {
  function compile(type, src) {
    const s = gl.createShader(type);
    if (!s) throw new Error('Could not allocate a WebGL shader.');
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      throw new Error(message + '\n' + src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n'));
    }
    return s;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    if (!p) throw new Error('Could not allocate a WebGL program.');
    const shaders = [];
    try {
      shaders.push(compile(gl.VERTEX_SHADER, vs)); shaders.push(compile(gl.FRAGMENT_SHADER, fs));
      shaders.forEach(s => gl.attachShader(p, s));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name.replace('[0]', '')] = gl.getUniformLocation(p, name); }
      return { p, u };
    } catch (error) { gl.deleteProgram(p); throw error; }
    finally { shaders.forEach(s => gl.deleteShader(s)); }
  }
  function dataTexture(w, h, data) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    if (!t) throw new Error('Could not allocate a WebGL data texture.');
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, data);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) { gl.deleteTexture(t); throw new Error(`Could not allocate a WebGL data texture (0x${error.toString(16)}).`); }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return { t, w, h, data };
  }
  function updateTexture(tex) {
    gl.bindTexture(gl.TEXTURE_2D, tex.t);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, tex.w, tex.h, gl.RGBA, gl.FLOAT, tex.data);
  }
  const hasFloat = !!gl.getExtension('EXT_color_buffer_float');
  gl.getExtension('OES_texture_float_linear');
  function target(w, h) {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    if (!tex) throw new Error('Could not allocate a WebGL render texture. Try a smaller browser window.');
    if (hasFloat) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    if (!fb) { gl.deleteTexture(tex); throw new Error('Could not allocate a WebGL framebuffer.'); }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER), error = gl.getError();
    if (status !== gl.FRAMEBUFFER_COMPLETE || error !== gl.NO_ERROR) {
      gl.deleteFramebuffer(fb); gl.deleteTexture(tex);
      throw new Error(`WebGL render target is unavailable (framebuffer 0x${status.toString(16)}, error 0x${error.toString(16)}). Try a smaller browser window.`);
    }
    return { fb, tex, w, h };
  }
  function freeTarget(t) { if (t) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); } }
  return { program, dataTexture, updateTexture, target, freeTarget };
}
