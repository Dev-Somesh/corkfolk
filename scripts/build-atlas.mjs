// Regenerates public/assets/countries-110m.js from countries-110m.json.
// The .js wrapper exists so the pages work from file:// (browsers block fetch there).
import { readFileSync, writeFileSync } from 'node:fs';
const dir = new URL('../public/assets/', import.meta.url);
const json = readFileSync(new URL('countries-110m.json', dir), 'utf8');
writeFileSync(new URL('countries-110m.js', dir), `// World Atlas countries-110m\nwindow.WORLD_ATLAS=${json};\n`);
console.log('Wrote public/assets/countries-110m.js');
