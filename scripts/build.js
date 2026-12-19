import { copyFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { RUMBLE_JSON_EXAMPLES } from '../src/index.js';

await build({
  entryPoints: ['src/index.js'],
  outfile: 'dist/joycon2-webble.js',
  bundle: true,
  format: 'esm',
  charset: 'utf8',
  legalComments: 'inline',
});
await writeFile('examples/rumble-patterns.json', JSON.stringify(RUMBLE_JSON_EXAMPLES, null, 2) + '\n');
await copyFile('src/index.d.ts', 'dist/joycon2-webble.d.ts');
