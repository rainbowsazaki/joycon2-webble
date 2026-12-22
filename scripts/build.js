import { readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { RUMBLE_JSON_EXAMPLES } from '../src/index.js';

const license = await readFile('LICENSE', 'utf8');
const banner = `/*!\n${license.trimEnd()}\n*/`;

await build({
  banner: { js: banner },
  entryPoints: ['src/index.js'],
  outfile: 'dist/joycon2-webble.js',
  bundle: true,
  format: 'esm',
  charset: 'utf8',
  legalComments: 'inline',
});
await writeFile('examples/rumble-patterns.json', JSON.stringify(RUMBLE_JSON_EXAMPLES, null, 2) + '\n');
const types = await readFile('src/index.d.ts', 'utf8');
await writeFile('dist/joycon2-webble.d.ts', banner + '\n' + types);
