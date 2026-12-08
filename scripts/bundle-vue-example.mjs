/*
 * Bundles examples/vue (Vue + @passkeyux/vue + the elements) into
 * examples/vue/dist/app.js, which the demo server serves at /vue.
 * Needs vue installed (npm install) and the packages built (npm run build).
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function bundleVueExample({ logLevel = 'warning' } = {}) {
  const outfile = path.join(root, 'examples', 'vue', 'dist', 'app.js');
  await build({
    entryPoints: [path.join(root, 'examples', 'vue', 'main.js')],
    outfile,
    bundle: true,
    format: 'esm',
    target: 'es2022',
    // Vue's bundler build expects these compile-time flags. Development mode keeps
    // Vue's runtime warnings on, which the e2e test treats as failures.
    define: {
      'process.env.NODE_ENV': '"development"',
      __VUE_OPTIONS_API__: 'true',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
    },
    legalComments: 'none',
    logLevel,
  });
  return outfile;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log('bundled', await bundleVueExample());
}
