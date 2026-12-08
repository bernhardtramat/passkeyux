/**
 * Bundles examples/react (React + @passkeyux/react + the elements) into
 * examples/react/dist/app.js, which the demo server serves at /react.
 * Needs react and react-dom installed (npm install) and the packages built (npm run build).
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function bundleReactExample({ logLevel = 'warning' } = {}) {
  const outfile = path.join(root, 'examples', 'react', 'dist', 'app.js');
  await build({
    entryPoints: [path.join(root, 'examples', 'react', 'main.jsx')],
    outfile,
    bundle: true,
    format: 'esm',
    target: 'es2022',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    legalComments: 'none',
    logLevel,
  });
  return outfile;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log('bundled', await bundleReactExample());
}
