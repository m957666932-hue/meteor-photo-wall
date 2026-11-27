// A local-only editor. The original files are decoded one at a time; the server
// receives optimized copies and commits the compatible catalogs as one batch.
const $ = selector => document.querySelector(selector);
const dialog = $('#photo-import'), opener = $('#photo-import-open'), form = $('#photo-import-form');
const files = $('#import-files'), choose = $('#import-choose'), target = $('#import-story-target');
const storyTitle = $('#import-story-title'), list = $('#import-photos'), status = $('#import-status');
const error = $('#import-error'), progress = $('#import-progress'), save = $('#import-save');
const cancel = $('#import-cancel'), close = $('#import-close'), success = $('#import-success');
const ALLOWED = /\.(jpe?g|png|webp|avif)$/i, MAX_SOURCE_BYTES = 32 * 1024 * 1024;
let library = null, photos = [], fetching = false, processing = false, submitting = false;
let generation = 0, fetchController = null, completedURL = '', sequence = 0;

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const currentStory = () => library?.stories.find(story => story.id === target.value);
const remaining = () => Math.max(0, Math.min(8 - (currentStory()?.count || 0),
  72 - (library?.newLibrary ? 0 : library?.photoCount || 0)));
function message(text = '') { error.textContent = text; error.hidden = !text; }
function cleanPhotos() {
  photos.forEach(photo => URL.revokeObjectURL(photo.preview));
  photos = []; list.replaceChildren(); files.value = '';
}
function update() {
  const blocked = fetching || processing || submitting || !library?.canImport;
  const capacity = remaining();
  choose.disabled = blocked || photos.length >= capacity;
  choose.firstChild.textContent = photos.length ? '添加照片' : '选择照片';
  save.disabled = blocked || !photos.length || photos.length > capacity;
  close.disabled = submitting; cancel.disabled = submitting;
  target.disabled = blocked;
  storyTitle.disabled = blocked;
  storyTitle.readOnly = !!currentStory();
  $('#import-empty').hidden = photos.length > 0;
  const existing = currentStory();
  $('#import-capacity').textContent = library && !library.newLibrary && library.photoCount >= 72
    ? '本地照片库已达72张，暂时不能继续添加。' : existing
    ? `已有${existing.count}张，本次还可添加${capacity}张。按这里的顺序追加。`
    : `每条故事最多8张，当前已选${photos.length}张。按这里的顺序展开。`;
  if (!processing && !submitting) progress.textContent = photos.length ? `已选${photos.length}张照片` : '';
  list.querySelectorAll('input,textarea').forEach(node => { node.disabled = blocked; });
  list.querySelectorAll('button').forEach(node => {
    const index = photos.findIndex(photo => photo.key === node.closest('.import-photo').dataset.key);
    node.disabled = blocked || (node.dataset.action === 'up' && index === 0)
      || (node.dataset.action === 'down' && index === photos.length - 1);
  });
  dialog.setAttribute('aria-busy', String(fetching || processing || submitting));
}
function renderPhotos() {
  list.replaceChildren();
  photos.forEach((photo, index) => {
    const row = element('li', 'import-photo'); row.dataset.key = photo.key;
    const media = element('div', 'import-photo-media'), image = element('img');
    image.src = photo.preview; image.alt = photo.title || `第${index + 1}张照片`; image.width = image.height = 320;
    media.append(image, element('span', 'import-photo-number', String(index + 1)));
    const actions = element('div', 'import-photo-actions');
    for (const [action, label] of [['up', '↑'], ['down', '↓'], ['remove', '移除']]) {
      const button = element('button', '', label); button.type = 'button'; button.dataset.action = action;
      button.setAttribute('aria-label', `第${index + 1}张${action === 'up' ? '上移' : action === 'down' ? '下移' : '移除'}`);
      actions.append(button);
    }
    media.append(actions);
    const fields = element('div', 'import-photo-fields');
    for (const [field, label, placeholder] of [['title', '照片标题', '这一刻的名字'], ['date', '日期（可选）', ''], ['text', '想说的话（可选）', '写下与这张照片有关的回忆…']]) {
      const wrapper = element('label', '', label), input = element(field === 'text' ? 'textarea' : 'input');
      if (field !== 'text') input.type = field === 'date' ? 'date' : 'text';
      input.dataset.field = field; input.value = photo[field]; input.placeholder = placeholder;
      input.maxLength = field === 'text' ? 4000 : field === 'title' ? 120 : 80;
      input.setAttribute('aria-label', `第${index + 1}张${label}`);
      input.addEventListener('input', () => { photo[field] = input.value; });
      wrapper.append(input); fields.append(wrapper);
    }
    row.append(media, fields); list.append(row);
  });
  update();
}

async function loadLibrary(epoch) {
  fetching = true; update();
  fetchController = new AbortController();
  try {
    const response = await fetch('./api/library', { cache: 'no-store', credentials: 'same-origin', signal: fetchController.signal });
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('本地预览服务需要更新，请重新启动网站后再试。');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || data.message || '暂时无法读取本地相册，请稍后重试。');
    if (!data.available || typeof data.revision !== 'string' || typeof data.token !== 'string' || !Array.isArray(data.stories)) throw new Error('本地相册暂时无法连接，请重新启动网站后再试。');
    if (epoch !== generation || !dialog.open) return;
    library = data;
    const previous = target.value;
    target.replaceChildren(new Option('新建故事', ''));
    for (const story of library.stories) {
      const option = new Option(`${story.title} · ${story.count}/8张`, story.id);
      option.disabled = story.count >= 8; target.append(option);
    }
    if (library.stories.some(story => story.id === previous && story.count < 8)) target.value = previous;
    $('#import-target-label').hidden = !library.stories.length;
    const note = $('#import-note');
    note.hidden = !library.newLibrary;
    note.textContent = '首次导入会启用你的个人照片库，原目录将自动备份。';
    status.textContent = !library.canImport ? (library.message || '照片库暂时无法导入，请先处理现有照片的缺失问题。')
      : library.newLibrary ? '为你们建立第一条照片故事。' : library.photoCount >= 72
        ? '本地相册已有72张照片，已达到当前容量。' : `本地相册已有${library.photoCount}张照片，可以新建故事或继续追加。`;
    if (currentStory()) storyTitle.value = currentStory().title;
  } catch (failure) {
    if (epoch !== generation || failure.name === 'AbortError') return;
    library = null; status.textContent = '暂时未连接到本地相册。';
    message(failure.message || '无法连接本地相册，请重新启动网站后再试。');
  } finally {
    if (epoch === generation) { fetching = false; update(); }
  }
}
function openImporter() {
  if (dialog.open) return;
  generation++; library = null; completedURL = ''; fetching = processing = submitting = false;
  cleanPhotos(); message(); success.hidden = true; form.hidden = false; target.value = ''; storyTitle.value = '我们的故事';
  $('#import-target-label').hidden = true; $('#import-note').hidden = true;
  status.textContent = '正在连接本地相册…'; progress.textContent = '';
  dialog.showModal(); document.body.classList.add('import-open');
  document.dispatchEvent(new CustomEvent('undertow:import-toggle', { detail: { open: true } }));
  loadLibrary(generation);
}
function closeImporter() {
  if (submitting) return;
  const destination = completedURL;
  dialog.close();
  if (destination) location.assign(destination);
}
opener.addEventListener('click', openImporter);
close.addEventListener('click', closeImporter); cancel.addEventListener('click', closeImporter);
dialog.addEventListener('cancel', event => { event.preventDefault(); closeImporter(); });
dialog.addEventListener('close', () => {
  generation++; fetchController?.abort(); cleanPhotos(); processing = fetching = false;
  document.body.classList.remove('import-open');
  document.dispatchEvent(new CustomEvent('undertow:import-toggle', { detail: { open: false } }));
  opener.focus({ preventScroll: true });
});
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeImporter();
});
dialog.addEventListener('keydown', event => { event.stopPropagation(); });
document.addEventListener('keydown', event => {
  if (!dialog.open || event.key !== 'Tab') return;
  const controls = [...dialog.querySelectorAll('button,input,textarea,select,a[href],[tabindex]')]
    .filter(node => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length > 0);
  if (!controls.length) { event.preventDefault(); dialog.focus(); return; }
  const index = controls.indexOf(document.activeElement);
  if (event.shiftKey && index <= 0) {
    event.preventDefault(); controls.at(-1).focus();
  } else if (!event.shiftKey && (index < 0 || index === controls.length - 1)) {
    event.preventDefault(); controls[0].focus();
  }
}, true);
choose.addEventListener('click', () => files.click());
target.addEventListener('change', () => {
  storyTitle.value = currentStory()?.title || '我们的故事'; message(); update();
  if (photos.length > remaining()) message(`这条故事还可以添加${remaining()}张，请先移除多余的照片或选择新建故事。`);
});
list.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || processing || submitting) return;
  const index = photos.findIndex(photo => photo.key === button.closest('.import-photo').dataset.key);
  if (index < 0) return;
  const action = button.dataset.action, key = photos[index].key;
  if (action === 'remove') { URL.revokeObjectURL(photos[index].preview); photos.splice(index, 1); }
  else {
    const other = index + (action === 'up' ? -1 : 1);
    if (other < 0 || other >= photos.length) return;
    [photos[index], photos[other]] = [photos[other], photos[index]];
  }
  message(); renderPhotos();
  const focus = action === 'remove' ? list.children[Math.min(index, photos.length - 1)]?.querySelector('[data-action=remove]')
    : [...list.children].find(row => row.dataset.key === key)?.querySelector(`[data-action=${action}]`);
  (focus || choose).focus({ preventScroll: true });
});

const canvasBlob = (canvas, quality) => new Promise((resolve, reject) => canvas.toBlob(
  blob => blob ? resolve(blob) : reject(new Error('照片处理失败，请换一张或先导出为 JPG。')), 'image/webp', quality));
async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try { const image = await createImageBitmap(file, { imageOrientation: 'from-image' }); return { image, width: image.width, height: image.height, close: () => image.close() }; }
    catch { /* The image element handles formats not supported by ImageBitmap. */ }
  }
  const url = URL.createObjectURL(file), image = new Image();
  try { image.src = url; await image.decode(); return { image, width: image.naturalWidth, height: image.naturalHeight,
    close: () => { image.removeAttribute('src'); URL.revokeObjectURL(url); } }; }
  catch { URL.revokeObjectURL(url); throw new Error('无法读取照片，请先转为 JPG、PNG 或 WebP。'); }
}
async function preparePhoto(file) {
  if (!ALLOWED.test(file.name)) throw new Error('暂不支持此格式，请先转为 JPG、PNG 或 WebP。');
  if (file.size > MAX_SOURCE_BYTES) throw new Error('单张原图超过32MB，请先缩小后再选择。');
  const decoded = await decode(file), canvas = document.createElement('canvas'), thumb = document.createElement('canvas');
  try {
    if (!decoded.width || !decoded.height || decoded.width * decoded.height > 80_000_000) throw new Error('照片尺寸过大，请先将长边缩小到2400像素左右。');
    const ratio = Math.min(1, 2048 / Math.max(decoded.width, decoded.height));
    canvas.width = Math.max(1, Math.round(decoded.width * ratio)); canvas.height = Math.max(1, Math.round(decoded.height * ratio));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前浏览器无法处理照片，请重试。');
    context.drawImage(decoded.image, 0, 0, canvas.width, canvas.height);
    const blob = await canvasBlob(canvas, .9), scale = Math.min(1, 320 / Math.max(canvas.width, canvas.height));
    if (blob.size > 8 * 1024 * 1024) throw new Error('处理后的照片仍然过大，请先缩小原图。');
    thumb.width = Math.max(1, Math.round(canvas.width * scale)); thumb.height = Math.max(1, Math.round(canvas.height * scale));
    const thumbContext = thumb.getContext('2d');
    if (!thumbContext) throw new Error('无法生成照片预览，请重试。');
    thumbContext.drawImage(canvas, 0, 0, thumb.width, thumb.height);
    const preview = URL.createObjectURL(await canvasBlob(thumb, .82));
    return { key: String(++sequence), name: file.name, blob, preview,
      title: [...file.name.replace(/\.[^.]+$/, '')].slice(0, 120).join(''), date: '', text: '' };
  } finally { decoded.close(); canvas.width = canvas.height = thumb.width = thumb.height = 1; }
}
files.addEventListener('change', async () => {
  const selected = [...files.files]; files.value = '';
  if (!selected.length || processing || submitting || !library?.canImport) return;
  if (selected.length + photos.length > remaining()) { message(`这条故事本次最多可添加${remaining()}张照片，请减少选择。`); return; }
  const epoch = generation, failures = [];
  processing = true; message(); update();
  for (let i = 0; i < selected.length; i++) {
    progress.textContent = `正在准备照片 ${i + 1}/${selected.length}…`;
    try {
      const photo = await preparePhoto(selected[i]);
      if (epoch !== generation || !dialog.open) { URL.revokeObjectURL(photo.preview); return; }
      photos.push(photo); renderPhotos();
    } catch (failure) { failures.push(`${selected[i].name}：${failure.message}`); }
    if (epoch !== generation || !dialog.open) return;
  }
  processing = false; update();
  if (failures.length) message(failures.join('\n'));
});

const encodeBlob = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1]);
  reader.onerror = () => reject(new Error('无法读取处理后的照片，请重新选择。'));
  reader.readAsDataURL(blob);
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submitting || processing || fetching || !library?.canImport) return;
  if (!photos.length || photos.length > remaining()) { message('请在可添加数量内选择照片。'); return; }
  const title = storyTitle.value.trim();
  if (!title) { message('请给这条故事起个名字。'); storyTitle.focus(); return; }
  submitting = true; message(); progress.textContent = '正在保存照片，请稍候…'; update();
  try {
    const payload = { revision: library.revision, newLibrary: !!library.newLibrary,
      story: { id: target.value || null, title }, photos: [] };
    for (const photo of photos) payload.photos.push({ name: photo.name, type: photo.blob.type,
      data: await encodeBlob(photo.blob), title: photo.title.trim(), date: photo.date, text: photo.text });
    const body = JSON.stringify(payload);
    if (new Blob([body]).size > 30 * 1024 * 1024) throw new Error('这批照片较大，请减少数量后再导入。');
    const response = await fetch('./api/photos', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Undertow-Token': library.token }, body });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 409) await loadLibrary(generation);
      throw new Error(result.error || result.message || '保存未完成，请检查照片后重试。');
    }
    if (!result.storyId || !Number.isInteger(result.count)) throw new Error('保存结果无法确认，请关闭后重新打开相册查看。');
    const url = new URL(location.href); url.searchParams.delete('demo'); url.searchParams.set('intro', 'off');
    // A personal album already uses this route. Change the query so following a
    // success link reloads its updated catalog instead of only changing the hash.
    url.searchParams.set('library', Date.now().toString(36));
    url.hash = ''; completedURL = url.href; $('#import-view-curtain').href = url.href;
    url.hash = `#/story/${encodeURIComponent(result.storyId)}`; $('#import-view-story').href = url.href;
    $('#import-result').textContent = `已保存${result.count}张照片到「${result.storyTitle || title}」。选择一种方式，看看你们的故事。`;
    cleanPhotos(); form.hidden = true; success.hidden = false;
    $('#import-view-story').focus({ preventScroll: true });
  } catch (failure) { message(failure.message || '连接中断，保存结果暂时无法确认，请重新打开相册查看。'); }
  finally { submitting = false; update(); }
});
addEventListener('pagehide', () => { generation++; fetchController?.abort(); cleanPhotos(); });
