/**
 * Assembles the single published package, `passkeyux`, from the six workspace
 * packages' build output:
 *
 *   packages/core/dist                    -> packages/passkeyux/dist/core           (passkeyux)
 *   packages/server/dist                  -> packages/passkeyux/dist/server         (passkeyux/server)
 *   packages/elements/dist                -> packages/passkeyux/dist/elements       (passkeyux/elements)
 *   packages/react/dist                   -> packages/passkeyux/dist/react          (passkeyux/react)
 *   packages/vue/dist                     -> packages/passkeyux/dist/vue            (passkeyux/vue)
 *   packages/verifier-simplewebauthn/dist -> packages/passkeyux/dist/simplewebauthn (passkeyux/simplewebauthn)
 *
 * Imports between them ('@passkeyux/core', import('@passkeyux/elements'), ...) are
 * rewritten to relative paths, so each module exists once in the package and the
 * scoped names never reach users. Run after the six packages are built.
 */
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkgDir = path.join(root, 'packages', 'passkeyux');
const out = path.join(pkgDir, 'dist');
const REPO = 'https://github.com/bernhardtramat/passkeyux/blob/main/';

// workspace package -> folder inside passkeyux/dist
const PARTS = {
  core: 'core',
  server: 'server',
  elements: 'elements',
  react: 'react',
  vue: 'vue',
  'verifier-simplewebauthn': 'simplewebauthn',
};

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(p);
    else yield p;
  }
}

await rm(out, { recursive: true, force: true });

for (const [name, folder] of Object.entries(PARTS)) {
  const from = path.join(root, 'packages', name, 'dist');
  const to = path.join(out, folder);
  await mkdir(to, { recursive: true });
  // Source maps point at ../src files that are not published, so leave them out.
  await cp(from, to, { recursive: true, filter: (src) => !src.endsWith('.map') });
}

// Rewrite '@passkeyux/<name>' (in `from '...'`, `import('...')` and `import type`)
// to a relative path from the file that contains it.
const SPECIFIER = /(['"])@passkeyux\/([a-z-]+)\1/g;
let rewritten = 0;
for await (const file of walk(out)) {
  if (!/\.(js|d\.ts)$/.test(file)) continue;
  const src = await readFile(file, 'utf8');
  const next = src.replace(SPECIFIER, (match, quote, name) => {
    const folder = PARTS[name];
    if (!folder) throw new Error(`${path.relative(root, file)}: unknown package ${match}`);
    let rel = path.relative(path.dirname(file), path.join(out, folder, 'index.js')).split(path.sep).join('/');
    if (!rel.startsWith('.')) rel = './' + rel;
    rewritten++;
    return quote + rel + quote;
  });
  if (next !== src) await writeFile(file, next);
}

// npm shows the package's own README and LICENSE. Use the repo's, with relative
// links made absolute so they work on npmjs.com.
const readme = (await readFile(path.join(root, 'README.md'), 'utf8')).replace(
  /\]\((?!https?:|#|mailto:)([^)]+)\)/g,
  (_m, link) => `](${REPO}${link.replace(/^\.\//, '')})`,
);
await writeFile(path.join(pkgDir, 'README.md'), readme);
await cp(path.join(root, 'LICENSE'), path.join(pkgDir, 'LICENSE'));

console.log(`assembled packages/passkeyux/dist (${rewritten} imports rewritten)`);
