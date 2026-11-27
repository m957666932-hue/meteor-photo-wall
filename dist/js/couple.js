// Local identity only: no photos or personal details leave this site.
const DAY = 86400000;
const DEFAULT_NAMES = ['你', '我'];
const cleanText = (value, fallback, limit) => typeof value === 'string' && value.trim()
  ? Array.from(value.trim()).slice(0, limit).join('') : fallback;

// UTC is used only for arithmetic on calendar components. The current day is
// taken from local time, so DST changes cannot add or remove an anniversary day.
export function anniversaryDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const stamp = Date.UTC(year, month - 1, day);
  const date = new Date(stamp);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? stamp / DAY : null;
}

export function coupleDetails(input = {}, now = new Date()) {
  const config = input && typeof input === 'object' ? input : {};
  const configuredNames = Array.isArray(config.names) ? config.names : [];
  const names = DEFAULT_NAMES.map((fallback, i) => cleanText(configuredNames[i], fallback, 40));
  const anniversary = anniversaryDay(config.anniversary) === null ? null : config.anniversary;
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY;
  const days = anniversary && Number.isFinite(today) ? today - anniversaryDay(anniversary) + 1 : null;
  const dateLabel = anniversary ? anniversary.replaceAll('-', '.') : '';
  return {
    names,
    anniversary,
    subtitle: cleanText(config.subtitle, '从相遇那天起', 120),
    days: days !== null && days > 0 ? days : null,
    dateText: anniversary ? (days > 0 ? `相伴第 ${days.toLocaleString('zh-CN')} 天 · ${dateLabel}` : dateLabel) : '',
  };
}

export async function initCoupleIdentity({ enabled = true } = {}) {
  const element = document.getElementById('couple-identity');
  const noop = { setPresence() {} };
  if (!element) return noop;
  element.hidden = !enabled;
  if (!enabled) return noop;

  function render(config) {
    const details = coupleDetails(config);
    for (let i = 0; i < 2; i++) element.querySelector(`[data-couple-name="${i}"]`).textContent = details.names[i];
    element.classList.toggle('long-names', details.names.some(name => Array.from(name).length > 6));
    element.querySelector('[data-couple-subtitle]').textContent = details.subtitle;
    const date = element.querySelector('[data-couple-date]');
    date.textContent = details.dateText;
    date.hidden = !details.dateText;
  }
  render({});
  // Resolve the API immediately; optional configuration never delays WebGL.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  fetch('./couple.json', { signal: controller.signal })
    .then(response => response.ok ? response.json() : null)
    .then(config => { if (config) render(config); })
    .catch(() => {})
    .finally(() => clearTimeout(timeout));

  let previous = -1;
  return {
    setPresence(value) {
      const presence = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
      if (Math.abs(presence - previous) < .001) return;
      previous = presence;
      element.style.setProperty('--couple-presence', presence.toFixed(3));
      element.setAttribute('aria-hidden', String(presence < .01));
    },
  };
}
