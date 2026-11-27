// Choose an authored timeline without turning the waterfall into a photo list.
// The renderer owns travel, selection, history and the existing story opening.
const $ = selector => document.querySelector(selector);
const opener = $('#timeline-open'), dialog = $('#timeline-picker'), close = $('#timeline-close');
const search = $('#timeline-search'), list = $('#timeline-list'), summary = $('#timeline-summary');
const number = $('#timeline-number'), numberForm = $('#timeline-number-form');
const numberError = $('#timeline-number-error'), overlay = $('#timeline-tracing');
const traceText = $('#timeline-tracing-text'), cancel = $('#timeline-cancel');
let entries = [], matches = [], ready = false, restoreFocus = true;

function node(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text != null) item.textContent = text;
  return item;
}
function modalState(open) {
  if (document.body.classList.contains('timeline-open') === open) return;
  document.body.classList.toggle('timeline-open', open);
  document.dispatchEvent(new CustomEvent('undertow:timeline-toggle', { detail: { open } }));
}
function closePicker(focus = true) {
  restoreFocus = focus;
  dialog.close();
  // Clear the modal state before traceTo starts. The later native close event
  // must not emit a second toggle and accidentally cancel the new flight.
  modalState(false);
}
function trace(value) {
  const renderer = window.__undertow;
  if (!ready || typeof renderer?.traceTo !== 'function') return;
  closePicker(false);
  try {
    if (renderer.traceTo(value) === false) {
      $('#announce').textContent = '这条时光线暂时无法追溯，请稍后重试。';
      opener.focus({ preventScroll: true });
    }
  } catch {
    $('#announce').textContent = '这条时光线暂时无法追溯，请重新选择。';
    opener.focus({ preventScroll: true });
  }
}
function dateRange(entry) {
  const first = typeof entry.startDate === 'string' ? entry.startDate : '';
  const last = typeof entry.endDate === 'string' ? entry.endDate : '';
  return first && last && first !== last ? `${first} — ${last}` : first || last;
}
function render() {
  const query = search.value.trim().toLocaleLowerCase();
  matches = entries.filter(entry => `${entry.title} ${dateRange(entry)} ${entry.line + 1}`.toLocaleLowerCase().includes(query));
  list.replaceChildren();
  for (const entry of matches) {
    const item = node('li'), button = node('button', 'timeline-choice');
    button.type = 'button'; button.dataset.timeline = entry.id;
    const preview = node('span', 'timeline-preview');
    if (typeof entry.preview === 'string' && entry.preview) {
      const image = node('img'); image.alt = ''; image.src = entry.preview;
      image.loading = 'lazy'; image.decoding = 'async';
      image.addEventListener('error', () => { image.remove(); }, { once: true });
      preview.append(image);
    }
    const text = node('span', 'timeline-choice-text');
    text.append(node('strong', '', entry.title));
    const date = dateRange(entry);
    if (date) text.append(node('span', 'timeline-choice-date', date));
    text.append(node('span', 'timeline-choice-meta', `${entry.count}个瞬间 · 第${entry.line + 1}束光`));
    button.append(preview, text, node('span', 'timeline-choice-arrow', '↗'));
    button.addEventListener('click', () => trace(entry.id));
    item.append(button); list.append(item);
  }
  $('#timeline-empty').hidden = !ready || entries.length > 0;
  $('#timeline-no-match').hidden = !ready || !entries.length || matches.length > 0;
  summary.textContent = !ready ? '正在等待光幕展开…'
    : entries.length ? query ? `找到${matches.length}条时光线` : `${entries.length}条你们的时光线`
      : '你的回忆，会在这里留下坐标。';
}
function refresh() {
  const renderer = window.__undertow;
  ready = typeof renderer?.traceTo === 'function';
  entries = ready && Array.isArray(renderer.timelines) ? renderer.timelines.filter(entry =>
    typeof entry?.id === 'string' && typeof entry.title === 'string' && Number.isInteger(entry.line)
    && entry.line >= 0 && entry.line < 2400) : [];
  number.disabled = $('#timeline-number-go').disabled = !ready;
  $('#timeline-demo').hidden = new URLSearchParams(location.search).get('demo') !== '1';
  render();
  if (!ready && !$('#error').hidden) summary.textContent = '光幕暂未准备好，可以先导入照片，再重新打开相册。';
}
function openPicker() {
  if (dialog.open || document.body.classList.contains('import-open')) return;
  window.__undertow?.cancelTrace?.();
  restoreFocus = true; search.value = ''; number.value = ''; numberError.hidden = true;
  $('#timeline-number-details').open = false;
  refresh();
  dialog.showModal(); modalState(true);
  search.focus({ preventScroll: true });
}
opener.addEventListener('click', openPicker);
close.addEventListener('click', () => closePicker());
dialog.addEventListener('cancel', event => { event.preventDefault(); closePicker(); });
dialog.addEventListener('close', () => {
  modalState(false);
  if (restoreFocus) opener.focus({ preventScroll: true });
  restoreFocus = true;
});
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closePicker();
});
dialog.addEventListener('keydown', event => { event.stopPropagation(); });
document.addEventListener('keydown', event => {
  if (!dialog.open || event.key !== 'Tab') return;
  const controls = [...dialog.querySelectorAll('button,input,summary,a[href],[tabindex]')]
    .filter(control => {
      const collapsed = control.closest('details:not([open])');
      return !control.disabled && control.tabIndex >= 0 && control.getClientRects().length > 0
        && (!collapsed || control === collapsed.querySelector('summary'));
    });
  if (!controls.length) { event.preventDefault(); dialog.focus(); return; }
  const index = controls.indexOf(document.activeElement);
  if ((event.shiftKey && index <= 0) || (!event.shiftKey && (index < 0 || index === controls.length - 1))) {
    event.preventDefault(); (event.shiftKey ? controls.at(-1) : controls[0]).focus();
  }
}, true);
search.addEventListener('input', render);
search.addEventListener('keydown', event => {
  if (event.key === 'Enter' && ready && matches.length === 1) { event.preventDefault(); trace(matches[0].id); }
});
numberForm.addEventListener('submit', event => {
  event.preventDefault();
  const value = Number(number.value);
  if (!number.value.trim() || !Number.isInteger(value) || value < 1 || value > 2400) {
    numberError.textContent = '请输入1至2400之间的整数编号。'; numberError.hidden = false;
    number.focus(); return;
  }
  numberError.hidden = true; trace(value - 1);
});
number.addEventListener('input', () => { numberError.hidden = true; });
$('#timeline-import').addEventListener('click', () => {
  closePicker(false);
  $('#photo-import-open').click();
});
function traceState(event) {
  const state = event.detail || {};
  const active = state.active === true;
  overlay.hidden = !active;
  document.body.classList.toggle('tracing', active);
  if (active) {
    const title = typeof state.title === 'string' ? state.title : '这段回忆';
    traceText.textContent = `正在追溯「${title}」`;
    cancel.disabled = false;
  }
}
cancel.addEventListener('click', () => { window.__undertow?.cancelTrace?.(); });
addEventListener('undertow:ready', () => { if (dialog.open) refresh(); });
addEventListener('undertow:trace-state', traceState);
document.addEventListener('undertow:trace-state', traceState);

