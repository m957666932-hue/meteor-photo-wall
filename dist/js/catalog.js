import { NF, MAX_CHAPTERS } from './stories.js';

// Shared by the browser and the offline catalog check. No DOM or WebGL dependencies.
export function validateCatalog(catalog, data) {
  const fail = message => { throw new Error(message); };
  const text = value => typeof value === 'string' && value.trim().length > 0;
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const fields = (entry, names, where) => {
    for (const name of names) {
      if (entry[name] != null && typeof entry[name] !== 'string') fail(`${where}: ${name} must be text.`);
    }
  };
  if (!Array.isArray(catalog?.photos) || !catalog.photos.length) fail('photos.json must contain at least one photo.');
  if (!Array.isArray(data?.stories)) fail('stories.json must contain a stories array.');
  const ids = new Set();
  const photos = catalog.photos.map(p => {
    if (!object(p)) fail('Each photo must be an object.');
    if (!text(p?.id) || ids.has(p.id)) fail(`Missing or duplicate photo id: ${p?.id}`);
    if (!text(p.src) || !/^assets\/photos\/[\w./-]+$/.test(p.src) || p.src.split('/').includes('..')) {
      fail(`Photo ${p.id}: src must be a local path under assets/photos/ (use filenames without spaces).`);
    }
    fields(p, ['title', 'description', 'photographer', 'date', 'text', 'category', 'source_page', 'source_url'], `Photo ${p.id}`);
    ids.add(p.id);
    return { ...p, description: p.description ?? '', photographer: p.photographer ?? '', avg: [0.5, 0.5, 0.5] };
  });
  const lines = new Set(), storyIds = new Set();
  const authored = data.stories.map((s, k) => {
    if (!object(s)) fail('Each story must be an object.');
    if (!text(s?.id) || storyIds.has(s.id)) fail(`Missing or duplicate story id: ${s?.id}`);
    if (/^line-\d+$/.test(s.id)) fail(`Story ${s.id}: line-N ids are reserved for generated stories.`);
    if (!text(s.title)) fail(`Story ${s.id} needs a title.`);
    const line = s.line ?? Math.min(NF - 1, Math.round((k + 0.5) * NF / data.stories.length));
    if (!Number.isInteger(line) || line < 0 || line >= NF || lines.has(line)) fail(`Story ${s.id}: invalid or occupied line ${line}.`);
    if (!Array.isArray(s.chapters) || s.chapters.length < 1 || s.chapters.length > MAX_CHAPTERS) {
      fail(`Story ${s.id} must have 1–${MAX_CHAPTERS} chapters.`);
    }
    for (const c of s.chapters) {
      if (!object(c)) fail(`Story ${s.id}: each chapter must be an object.`);
      if (!ids.has(String(c?.photo))) fail(`Story ${s.id} references an unknown photo: ${c?.photo}`);
      fields(c, ['date', 'text', 'caption', 'credit'], `Story ${s.id}, photo ${c.photo}`);
    }
    lines.add(line); storyIds.add(s.id);
    return { ...s, line };
  });
  const journal = data.journal ?? [];
  if (!Array.isArray(journal) || journal.some(entry => !object(entry))) {
    fail('journal must be an array of date/text entries.');
  }
  journal.forEach(entry => fields(entry, ['date', 'text'], 'Journal entry'));
  return { photos, authored, journal };
}

export async function loadCatalog() {
  const read = async path => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`Could not load ${path} (${response.status}).`);
    return response.json();
  };
  const readCatalog = base => Promise.all([read(`${base}photos.json`), read(`${base}stories.json`)]);
  if (new URLSearchParams(location.search).get('demo') !== '1') {
    const [catalog, data] = await readCatalog('./');
    if (catalog.photos?.length !== 0 || data.stories?.length !== 0) {
      return { ...validateCatalog(catalog, data), demo: false };
    }
  }
  // Show the labelled sample until the first personal story has been imported.
  return { ...validateCatalog(...await readCatalog('./demo/')), demo: true };
}
