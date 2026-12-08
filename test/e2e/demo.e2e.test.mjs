// End-to-end: real Chromium + CDP virtual authenticator against the demo app.
// Exercises F01, F02, F08, F13, F17, F18, F19, F23, F24, F26, F28 in the browser.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startDemo } from '../../examples/demo/server.mjs';

const SHOTS = process.env.SCREENSHOTS_DIR ?? 'test-results';
let demo, browser;

before(async () => {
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
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { page, cdp, authenticatorId, errors, context };
}

// Robust against overlapping navigations (logout redirect followed immediately by a passkey sign-in redirect).
const onPath = (page, path) => page.waitForFunction((p) => location.pathname === p && document.readyState === 'complete', path);

async function signup(page, username, password = '') {
  await page.goto(demo.origin + '/login');
  await page.locator('summary').click();
  await page.fill('#su-user', username);
  if (password) await page.fill('#su-pass', password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await onPath(page, '/account');
}

test('password user: promo, create, sign in with passkey, reauth + delete', async () => {
  const { page, cdp, authenticatorId, errors } = await newPage();

  // --- Sign-in page: F02 priority, F18 autofill, F19 fallback
  await page.goto(demo.origin + '/login');
  const btn = page.locator('passkey-signin-button button');
  const fallback = page.locator('passkey-fallback');
  await btn.waitFor();
  const [b1, b2] = [await btn.boundingBox(), await fallback.boundingBox()];
  assert.ok(b1.y < b2.y, 'F02: passkey button renders above fallback even though it comes later in markup');
  assert.match(await page.getAttribute('#username', 'autocomplete'), /\bwebauthn\b/, 'F18: autocomplete token');
  await page.waitForFunction(() => document.querySelector('passkey-username-field')?.dataset.conditional);
  const conditional = await page.getAttribute('passkey-username-field', 'data-conditional');
  assert.equal(conditional, 'listening', 'F18: conditional mediation request pending');
  assert.match(await fallback.locator('[part="heading"]').innerText(), /Other ways to sign in/i);
  await page.screenshot({ path: `${SHOTS}/1-login.png` });

  // --- Account page: F01 promo + F23 empty state
  await signup(page, 'alice', 'correct horse');
  const promo = page.locator('passkey-promo');
  await promo.locator('text=Create a passkey').first().waitFor();
  await page.locator('passkey-manager >> text=You don’t have any passkeys yet.').waitFor();
  await page.screenshot({ path: `${SHOTS}/2-account-empty.png`, fullPage: true });

  // --- F08: create from settings (within the fresh-auth window: no reauth prompt)
  await page.locator('passkey-manager button[data-act="create"]').click();
  const card = page.locator('passkey-manager li');
  await card.waitFor();
  assert.equal(await card.count(), 1);
  assert.match(await card.innerText(), /Synced|This device only/);
  await page.waitForFunction(() => document.querySelector('passkey-promo')?.hidden === true);
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  assert.equal(credentials.length, 1);
  assert.equal(credentials[0].isResidentCredential, true, 'discoverable credential');
  await page.waitForFunction(() => document.getElementById('audit').textContent.includes('F'));
  const audit = await page.locator('#audit').textContent();
  for (const f of ['F01', 'F02', 'F08', 'F23', 'F24', 'F28', 'F13', 'F26']) assert.match(audit, new RegExp(f));
  await page.screenshot({ path: `${SHOTS}/3-account-with-passkey.png`, fullPage: true });

  // --- F18: sign out; the pending conditional request completes via autofill
  // (Chrome's virtual authenticator auto-selects the discoverable credential).
  await page.getByRole('button', { name: 'Sign out' }).click();
  await onPath(page, '/account');
  await card.waitFor();

  // --- F17: sign out again, hold back the conditional request, use the button instead
  let held = 0;
  await page.route('**/passkeys/signin/options', async (route) => {
    if (held++ === 0) await new Promise((r) => setTimeout(r, 4000));
    await route.continue().catch(() => {});
  });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await onPath(page, '/login');
  await page.locator('passkey-signin-button button').click();
  await onPath(page, '/account');
  await page.unroute('**/passkeys/signin/options');
  await card.waitFor();
  assert.match(await card.innerText(), /Last used/);

  // --- F24 + F28 + F26: delete after the 2 s reauth window lapses
  await page.waitForTimeout(2500);
  await card.locator('button').click();
  const dlg = page.locator('passkey-manager dialog');
  await dlg.locator('text=Delete this passkey?').waitFor();
  assert.match(await dlg.innerText(), /This is your only passkey/, 'F28: last-passkey warning');
  await page.screenshot({ path: `${SHOTS}/4-delete-confirm.png` });
  await dlg.locator('button[data-act="confirm"]').click();

  const reauth = page.locator('passkey-reauth-dialog dialog');
  await reauth.locator('text=Confirm it’s you').waitFor();
  assert.match(await reauth.innerText(), /Use a passkey/);
  assert.match(await reauth.innerText(), /Password/);
  await page.screenshot({ path: `${SHOTS}/5-reauth.png` });
  await reauth.locator('button[data-act="passkey"]').click();

  await page.locator('passkey-manager >> text=You don’t have any passkeys yet.').waitFor();
  assert.deepEqual(errors, []);
});

test('passkey-only user: the last passkey is guarded (F28)', async () => {
  const { page, errors } = await newPage();
  await signup(page, 'bob'); // no password
  await page.locator('passkey-manager button[data-act="create"]').click();
  await page.locator('passkey-manager li').waitFor();
  await page.locator('passkey-manager li button').click();
  const dlg = page.locator('passkey-manager dialog');
  await dlg.locator('text=You can’t delete your only passkey').waitFor();
  await page.screenshot({ path: `${SHOTS}/6-last-passkey-guard.png` });
  assert.equal(await dlg.locator('button[data-act="confirm"]').count(), 0, 'no destructive action offered');
  await dlg.locator('button[data-act="close"]').click();
  assert.deepEqual(errors, []);
});

test('reauth cancel leaves the passkey in place', async () => {
  const { page } = await newPage();
  await signup(page, 'carol', 'pw');
  await page.locator('passkey-manager button[data-act="create"]').click();
  await page.locator('passkey-manager li').waitFor();
  await page.waitForTimeout(2500);
  await page.locator('passkey-manager li button').click();
  await page.locator('passkey-manager dialog button[data-act="confirm"]').click();
  const reauth = page.locator('passkey-reauth-dialog dialog');
  await reauth.waitFor();
  // Wrong password shows an error and keeps the dialog open.
  await reauth.locator('#pw').fill('nope');
  await reauth.locator('form button').click();
  await reauth.locator('text=That password isn’t right.').waitFor();
  await reauth.locator('button[data-act="cancel"]').click();
  await page.waitForFunction(() => !document.querySelector('passkey-reauth-dialog'));
  assert.equal(await page.locator('passkey-manager li').count(), 1);
});
