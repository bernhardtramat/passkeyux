/**
 * Imports esbuild's build function and Node's path helpers
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/** ES models don't have __dirname; this convers the module's own file:// URL into a path */
const root = path.dirname(fileURLToPath(import.meta.url));
/** The absolute path to the elements package */
const pkg = path.join(root, '..', 'packages', 'elements');

await build({
  entryPoints: [path.join(pkg, 'src', 'index.ts')], //start from the src/index.ts file
  outfile: path.join(pkg, 'dist', 'index.js'), //output to dist/index.js
  bundle: true, //follow every import and bundle it all into the single file
  format: 'esm', //output ES module syntax
  target: 'es2022', //same language level as .tsc
  sourcemap: true, // w
  legalComments: 'none',
});
console.log('bundled packages/elements/dist/index.js');
