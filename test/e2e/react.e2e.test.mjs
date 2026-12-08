// End-to-end: the React wrappers (real React + react-dom) in Chromium with a
// virtual authenticator, served by the demo app at /react.
// Skipped when react / react-dom are not installed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startDemo } from '../../examples/demo/server.mjs';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { bundleReactExample } from '../../scripts/bundle-react-example.mjs';

// Skip (rather than fail) when React isn't installed or the packages aren't built.
let skip = false;
try {
  await bundleReactExample({ logLevel: 'silent' });
} catch {
  skip = 'React example could not be bundled: run npm install && npm run build first';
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
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { page, errors };
}

test('React app: layout, create via manager, callbacks, hook sync, SPA sign-in, delete with reauth', { skip }, async () => {
  const { page, errors } = await newPage();
  await page.goto(demo.origin + '/react');

  // --- Sign-in view: wrappers render the custom elements and they upgrade
  const btn = page.locator('passkey-signin-button button');
  await btn.waitFor();
  const [b1, b2] = [await btn.boundingBox(), await page.locator('passkey-fallback').boundingBox()];
  assert.ok(b1.y < b2.y, 'F02: slot="passkeys" child renders first');
  assert.equal(await page.getAttribute('passkey-signin-button', 'slot'), 'passkeys');
  assert.equal(await page.getAttribute('passkey-signin-button', 'api'), '/passkeys', 'api comes from PasskeyProvider');
  assert.equal(await page.getAttribute('passkey-signin-button', 'redirect'), null);
  await page.waitForFunction(() => document.querySelector('passkey-username-field')?.dataset.conditional === 'listening');
  assert.match(await page.getAttribute('#username', 'autocomplete'), /\bwebauthn\b/, 'F18 on a React-rendered input');

  // --- Sign up without leaving the page (SPA transition)
  await page.locator('summary').click();
  await page.fill('#su-user', 'rita');
  await page.fill('#su-pass', 'pw');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.locator('h1', { hasText: 'Account settings' }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/react', 'no full-page navigation');

  // --- Promo visible; hook reports 0 passkeys
  await page.locator('passkey-promo >> text=Not now').waitFor();
  assert.equal(await page.getAttribute('passkey-promo', 'dismissible'), '', 'boolean attribute is present, not "true"');
  await page.locator('#count', { hasText: '0 passkeys' }).waitFor();

  // --- Create via the manager: onCreated fires, usePasskeys re-syncs, promo hides
  await page.locator('passkey-manager button[data-act="create"]').click();
  await page.locator('passkey-manager li').waitFor();
  await page.locator('#notice', { hasText: 'Added' }).waitFor();
  await page.locator('#count', { hasText: '1 passkey' }).waitFor();
  await page.waitForFunction(() => document.querySelector('passkey-promo')?.hidden === true);
  await page.screenshot({ path: `${SHOTS}/react-1-account.png`, fullPage: true });

  // --- Sign out; hold the autofill request back and use the button; onSignIn swaps the view
  let held = 0;
  await page.route('**/passkeys/signin/options', async (route) => {
    if (held++ === 0) await new Promise((r) => setTimeout(r, 4000));
    await route.continue().catch(() => {});
  });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.locator('passkey-signin-button button').click();
  await page.locator('h1', { hasText: 'Account settings' }).waitFor();
  await page.unroute('**/passkeys/signin/options');
  assert.equal(new URL(page.url()).pathname, '/react');
  await page.locator('passkey-manager li').waitFor();

  // --- Delete after the reauth window: confirm, step-up with the passkey, onDeleted(wasLast)
  await page.waitForTimeout(2500);
  await page.locator('passkey-manager li button').click();
  await page.locator('passkey-manager dialog button[data-act="confirm"]').click();
  await page.locator('passkey-reauth-dialog dialog button[data-act="passkey"]').click();
  await page.locator('#notice', { hasText: 'your last passkey' }).waitFor();
  await page.locator('#count', { hasText: '0 passkeys' }).waitFor();
  assert.deepEqual(errors, []);
});

test('React app: autofill sign-in completes through PasskeyUsernameField onSignIn', { skip }, async () => {
  const { page, errors } = await newPage();
  await page.goto(demo.origin + '/react');
  await page.locator('summary').click();
  await page.fill('#su-user', 'omar');
  await page.getByRole('button', { name: 'Create account' }).click(); // passkey-only account
  await page.locator('passkey-manager button[data-act="create"]').click();
  await page.locator('passkey-manager li').waitFor();
  await page.getByRole('button', { name: 'Sign out' }).click();
  // The virtual authenticator answers the conditional request as soon as the sign-in view mounts.
  await page.locator('h1', { hasText: 'Account settings' }).waitFor();
  await page.locator('#count', { hasText: '1 passkey' }).waitFor();
  assert.deepEqual(errors, []);
});

test('usePasskeys hook: create, list, remove (with last-passkey guard) and signIn without any component', { skip }, async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/hook-app.jsx', import.meta.url))],
    bundle: true, format: 'esm', jsx: 'automatic', write: false, logLevel: 'warning',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const { page, errors } = await newPage();
  await page.route('**/hook-test', (r) => r.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script type="module" src="/hook-app.js"></script>' }));
  await page.route('**/hook-app.js', (r) => r.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text }));

  // Signed out: an empty list, not an error.
  await page.goto(demo.origin + '/hook-test');
  await page.locator('#state', { hasText: '0:false' }).waitFor();
  assert.equal(await page.locator('#error').innerText(), '');

  // Sign up a passkey-only user through the demo's form endpoint, then reload the fixture.
  await page.evaluate(() => fetch('/auth/signup', { method: 'POST', body: new URLSearchParams({ username: 'hana' }) }));
  await page.reload();
  await page.locator('#state', { hasText: '0:false' }).waitFor();

  await page.click('#create');
  await page.locator('#state', { hasText: '1:false' }).waitFor();
  assert.equal(await page.locator('li').innerText(), 'Hook key');

  // The server refuses to delete the only passkey; the hook surfaces the message instead of throwing.
  await page.click('#remove');
  await page.locator('#error', { hasText: 'Add another way to sign in' }).waitFor();
  assert.equal(await page.locator('#state').innerText(), '1:false');

  // Sign out, then sign in through the hook.
  await page.evaluate(() => fetch('/auth/logout', { method: 'POST' }));
  await page.reload();
  await page.locator('#state', { hasText: '0:false' }).waitFor();
  await page.click('#signin');
  await page.waitForFunction(() => document.title === 'signin:true');
  await page.locator('#state', { hasText: '1:false' }).waitFor();
  assert.deepEqual(errors, []);
});

test('importing the React package on the server (SSR) does not touch browser globals', { skip }, async () => {
  const m = await import('@passkeyux/react');
  const { renderToString } = await import('react-dom/server');
  const { createElement: h } = await import('react');
  const html = renderToString(
    h(m.PasskeyProvider, { api: '/auth/passkeys' },
      h(m.PasskeyAuthMethods, null,
        h(m.PasskeyManager, { slot: 'passkeys', className: 'x' }),
        h(m.PasskeyPromo, { dismissible: true }))),
  );
  assert.match(html, /<passkey-auth-methods>/);
  assert.match(html, /<passkey-manager[^>]*api="\/auth\/passkeys"/);
  assert.match(html, /<passkey-manager[^>]*class="x"/);
  assert.match(html, /<passkey-manager[^>]*slot="passkeys"/);
  assert.match(html, /<passkey-promo[^>]*dismissible=""/);
});
