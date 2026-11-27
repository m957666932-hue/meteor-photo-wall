import { readFile, stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { validateCatalog } from '../dist/js/catalog.js';

const root = new URL('../dist/', import.meta.url);
try {
  const { values } = parseArgs({ options: { demo: { type: 'boolean', default: false }, 'data-only': { type: 'boolean', default: false } } });
  const base = values.demo ? new URL('demo/', root) : root;
  const read = async name => JSON.parse(await readFile(new URL(name, base), 'utf8'));
  const { photos, authored } = validateCatalog(await read('photos.json'), await read('stories.json'));
  console.log(`Catalog structure valid: ${photos.length} photos, ${authored.length} authored stories${values.demo ? ' (LOCAL TEST MATERIALS)' : ''}.`);
  if (values['data-only']) {
    console.log('File existence not checked (--data-only).');
  } else {
    const missing = (await Promise.all(photos.map(async p => {
      try { if (!(await stat(new URL(p.src, root))).isFile()) return p.src; }
      catch { return p.src; }
      return null;
    }))).filter(Boolean);
    if (missing.length) {
      console.error(`Missing local photos (${missing.length}/${photos.length}):\n${missing.map(src => `  ${src}`).join('\n')}`);
      console.error('The JSON is valid; restore these files or import a personal library. This is not a WebGL error.');
      process.exitCode = 1;
    } else {
      console.log(`All ${photos.length} local photo files exist.`);
    }
  }
  const mib = photos.length * 512 * 512 * 4 * 4 / 3 / 1024 / 1024;
  console.log(`Photo-array GPU estimate: ${mib.toFixed(1)} MiB before render targets and decoded originals.`);
  if (photos.length > 72) console.warn('Large library: test device memory before adding more photos; the texture-array limit is not a memory budget.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
