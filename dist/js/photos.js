export const LAYER = 512;

function decode(src) {
  return new Promise((res, rej) => {
    const img = new Image(); img.decoding = 'async';
    img.onload = () => { img.onload = img.onerror = null; res(img); };
    img.onerror = () => { img.onload = img.onerror = null; rej(new Error(`Could not load photo: ${src}. Check the local photo files; this is not a shader error.`)); };
    img.src = src;
  });
}
export async function loadTextures(gl, photos, onProgress) {
  const limit = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS);
  if (photos.length > limit) throw new Error(`This device supports at most ${limit} photos; the catalog has ${photos.length}.`);
  if (!photos.length) throw new Error('The photo catalog is empty.');
  if (gl.getParameter(gl.MAX_TEXTURE_SIZE) < LAYER) throw new Error(`This device cannot create the ${LAYER}px photo textures.`);
  // Each 512px RGBA layer, including mipmaps, costs about 1.33 MiB. Keep the
  // original array renderer bounded; a larger library needs a separate paging design.
  if (photos.length * LAYER * LAYER * 4 * 4 / 3 > 256 * 1024 * 1024) {
    throw new Error('This renderer supports at most 192 photos (about 256 MiB of photo textures). Use a smaller local catalog.');
  }
  const arrTex = gl.createTexture();
  if (!arrTex) throw new Error('Could not allocate the photo texture array.');
  try {
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, arrTex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1 + Math.log2(LAYER), gl.RGBA8, LAYER, LAYER, photos.length);
    const checkUpload = () => {
      const error = gl.getError();
      if (error !== gl.NO_ERROR) throw new Error(`Photo texture upload failed (WebGL 0x${error.toString(16)}). Reduce the catalog size and reload.`);
    };
    checkUpload();
    const scratch = document.createElement('canvas'); scratch.width = scratch.height = LAYER;
    const ctx = scratch.getContext('2d');
    if (!ctx) throw new Error('Could not create the photo resizing canvas.');
    ctx.imageSmoothingQuality = 'high';
    const tiny = document.createElement('canvas'); tiny.width = tiny.height = 8;
    const tctx = tiny.getContext('2d', { willReadFrequently: true });
    if (!tctx) throw new Error('Could not create the photo colour canvas.');
    let done = 0, failure = null;
    const queue = photos.map((_, i) => i);
    const worker = async () => {
      while (queue.length && !failure) {
        const i = queue.shift();
        let img;
        try {
          img = await decode(photos[i].src);
          if (failure) return;
          photos[i].aspect = img.naturalWidth / img.naturalHeight;
          ctx.clearRect(0, 0, LAYER, LAYER);
          ctx.drawImage(img, 0, 0, LAYER, LAYER); // stretched to the square layer; the stream restores the aspect
          tctx.drawImage(scratch, 0, 0, 8, 8);
          const px = tctx.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0;
          for (let j = 0; j < px.length; j += 4) { r += px[j]; g += px[j + 1]; b += px[j + 2]; }
          photos[i].avg = [r / 64 / 255, g / 64 / 255, b / 64 / 255];
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, arrTex);
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, LAYER, LAYER, 1, gl.RGBA, gl.UNSIGNED_BYTE, scratch);
          checkUpload();
          onProgress?.(++done / photos.length);
        } catch (error) { failure ??= error; }
        finally { img?.removeAttribute('src'); }
      }
    };
    // Wait for both workers before deleting a failed array so no upload races cleanup.
    await Promise.all([worker(), worker()]);
    if (failure) throw failure;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, arrTex);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    checkUpload();
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return arrTex;
  } catch (error) { gl.deleteTexture(arrTex); throw error; }
}
