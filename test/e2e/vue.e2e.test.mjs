// End-to-end: the Vue wrappers (real Vue 3) in Chromium with a virtual
// authenticator, served by the demo app at /vue.
// Skipped when vue is not installed or the packages aren't built.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { startDemo } from '../../examples/demo/server.mjs';
import { bundleVueExample } from '../../scripts/bundle-vue-example.mjs';

let skip = false;
try {
  await bundleVueExample({ logLevel: 'silent' });
} catch {
  skip = 'Vue example could not be bundled: run npm install && npm run build first';
}

const SHOTS = process.env.SCREENSHOTS_DIR ?? 'test-results';
let demo, browser;

before(async () => {
  if (skip) return;
  await mkdir(SHOTS, { recursive: true });
  demo = await startDemo({ port: 0, reauthMaxAgeSeconds: 2, quiet: true });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await demo?.close();
});

async function newPage() {
  const context = await browser.newContext({ viewport: { width: 900, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e));
  page.on('console', (m) => {
    const text = m.text();
    // Vue's development build reports misuse (unknown props, bad emits, failed resolution) as [Vue warn].
    if ((m.type() === 'error' && !/Failed to load resource/.test(text)) || /\[Vue warn\]/.test(text)) errors.push(text);
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { page, errors };
}

test('Vue app: layout, create via manager, emits, composable sync, SPA sign-in, delete with reauth', { skip }, async () => {
  const { page, errors } = await newPage();
  await page.goto(demo.origin + '/vue');

  const btn = page.locator('passkey-signin-button button');
  await btn.waitFor();
  const [b1, b2] = [await btn.boundingBox(), await page.locator('passkey-fallback').boundingBox()];
  assert.ok(b1.y < b2.y, 'F02: slot="passkeys" child renders first');
  assert.equal(await page.getAttribute('passkey-signin-button', 'slot'), 'passkeys', 'slot falls through to the element');
  assert.equal(await page.getAttribute('passkey-signin-button', 'api'), '/passkeys', 'api comes from the plugin');
  assert.equal(await page.getAttribute('passkey-signin-button', 'redirect'), null);
  await page.waitForFunction(() => document.querySelector('passkey-username-field')?.dataset.conditional === 'listening');
  assert.match(await page.getAttribute('#username', 'autocomplete'), /\bwebauthn\b/, 'F18 on a Vue-rendered input');

  await page.locator('summary').click();
  await page.fill('#su-user', 'vera');
  await page.fill('#su-pass', 'pw');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.locator('h1', { hasText: 'Account settings' }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/vue', 'no full-page navigation');

  await page.locator('passkey-promo >> text=Not now').waitFor();
  assert.equal(await page.getAttribute('passkey-promo', 'dismissible'), '', 'boolean attribute is present, not "true"');
  await page.locator('#count', { hasText: '0 passkeys' }).waitFor();

  await page.locator('passkey-manager button[data-act="create"]').click();
  await page.locator('passkey-manager li').waitFor();
  await page.locator('#notice', { hasText: 'Added' }).waitFor();
  await page.locator('#count', { hasText: '1 passkey' }).waitFor();
  await page.waitForFunction(() => document.querySelector('passkey-promo')?.hidden === true);
  await page.screenshot({ path: `${SHOTS}/vue-1-account.png`, fullPage: true });

  let held = 0;
  await page.route('**/passkeys/signin/options', async (route) => {
    if (held++ === 0) await new Promise((r) => setTimeout(r, 4000));
    await route.continue().catch(() => {});
  });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.locator('passkey-signin-button button').click();
  await page.locator('h1', { hasText: 'Account settings' }).waitFor();
  await page.unroute('**/passkeys/signin/options');
  assert.equal(new URL(page.url()).pathname, '/vue');
  await page.locator('passkey-manager li').waitFor();

  await page.waitForTimeout(2500);
  await page.locator('passkey-manager li button').click();
  await page.locator('passkey-manager dialog button[data-act="confirm"]').click();
  await page.locator('passkey-reauth-dialog dialog button[data-act="passkey"]').click();
  await page.locator('#notice', { hasText: 'your last passkey' }).waitFor();
  await page.locator('#count', { hasText: '0 passkeys' }).waitFor();
  assert.deepEqual(errors, []);
});

test('Vue app: autofill sign-in completes through PasskeyUsernameField sign-in event', { skip }, async () => {
  const { page, errors } = await newPage();
  await page.goto(demo.origin + '/vue');
  await page.locator('summary').click();
  await page.fill('#su-user', 'yuki');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.locator('passkey-manager button[data-act="create"]').click();
  await page.locator('passkey-manager li').waitFor();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.locator('h1', { hasText: 'Account settings' }).waitFor();
  await page.locator('#count', { hasText: '1 passkey' }).waitFor();
  assert.deepEqual(errors, []);
});

test('usePasskeys composable: create, list, remove (with last-passkey guard) and signIn without any component', { skip }, async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/composable-app.js', import.meta.url))],
    bundle: true, format: 'esm', write: false, logLevel: 'warning',
    define: { 'process.env.NODE_ENV': '"development"', __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' },
  });
  const { page, errors } = await newPage();
  await page.route('**/composable-test', (r) => r.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script type="module" src="/composable-app.js"></script>' }));
  await page.route('**/composable-app.js', (r) => r.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text }));

  await page.goto(demo.origin + '/composable-test');
  await page.locator('#state', { hasText: '0:false' }).waitFor();
  assert.equal(await page.locator('#error').innerText(), '');

  await page.evaluate(() => fetch('/auth/signup', { method: 'POST', body: new URLSearchParams({ username: 'ivo' }) }));
  await page.reload();
  await page.locator('#state', { hasText: '0:false' }).waitFor();

  await page.click('#create');
  await page.locator('#state', { hasText: '1:false' }).waitFor();
  assert.equal(await page.locator('li').innerText(), 'Composable key');

  await page.click('#remove');
  await page.locator('#error', { hasText: 'Add another way to sign in' }).waitFor();
  assert.equal(await page.locator('#state').innerText(), '1:false');

  await page.evaluate(() => fetch('/auth/logout', { method: 'POST' }));
  await page.reload();
  await page.locator('#state', { hasText: '0:false' }).waitFor();
  await page.click('#signin');
  await page.waitForFunction(() => document.title === 'signin:true');
  await page.locator('#state', { hasText: '1:false' }).waitFor();
  assert.deepEqual(errors, []);
});

test('server-side rendering with vue/server-renderer does not touch browser globals', { skip }, async () => {
  const { createSSRApp, h } = await import('vue');
  const { renderToString } = await import('vue/server-renderer');
  const m = await import('passkeyux/vue');
  const app = createSSRApp({
    render: () =>
      h(m.PasskeyProvider, { api: '/auth/passkeys' }, () =>
        h(m.PasskeyAuthMethods, null, () => [
          h(m.PasskeyManager, { slot: 'passkeys', class: 'x' }),
          h(m.PasskeyPromo, { dismissible: true }),
        ]),
      ),
  });
  const html = await renderToString(app);
  assert.match(html, /<passkey-auth-methods/);
  assert.match(html, /<passkey-manager[^>]*api="\/auth\/passkeys"/);
  assert.match(html, /<passkey-manager[^>]*class="x"/);
  assert.match(html, /<passkey-manager[^>]*slot="passkeys"/);
  // Vue's SSR writes an empty-string attribute in its short form (`dismissible`), which browsers read as "".
  assert.match(html, /<passkey-promo[^>]*\sdismissible(="")?[\s>]/);
});
