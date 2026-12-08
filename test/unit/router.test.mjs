import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SoftAuthenticator } from '../helpers/soft-authenticator.mjs';
import { startHarness } from '../helpers/harness.mjs';

let h;
const events = [];
before(async () => { h = await startHarness({ onEvent: (e) => events.push(e) }); });
after(() => h.close());

async function addPasskey(c, auth, name) {
  const o = await c.post('/passkeys/register/options');
  assert.equal(o.status, 200, JSON.stringify(o.body));
  const credential = auth.create(o.body.options);
  return c.post('/passkeys/register/verify', { ceremonyId: o.body.ceremonyId, credential, name });
}

test('secure defaults in creation options (F09/F10/F12)', async () => {
  const c = h.client();
  await c.post('/test/login', { userId: 'u1' });
  const o = await c.post('/passkeys/register/options');
  const { options } = o.body;
  assert.equal(options.authenticatorSelection.authenticatorAttachment, undefined, 'no attachment restriction');
  assert.equal(options.authenticatorSelection.residentKey, 'required');
  assert.equal(options.attestation, 'none');
  assert.deepEqual(options.excludeCredentials, []);
  assert.equal(options.user.name, 'alice@example.com');
  assert.notEqual(options.user.id, 'u1', 'user handle must not be the account id');
});

test('sign-in options use an empty allowCredentials (F17/F18/F20/F21)', async () => {
  const c = h.client();
  const o = await c.post('/passkeys/signin/options');
  assert.deepEqual(o.body.options.allowCredentials, []);
  assert.equal(o.body.options.rpId, 'localhost');
});

test('CSRF header is required on state-changing requests', async () => {
  const r = await fetch(h.origin + '/passkeys/signin/options', { method: 'POST' });
  assert.equal(r.status, 403);
});

test('F13: adding a passkey requires a fresh authentication', async () => {
  const c = h.client();
  await c.post('/test/login', { userId: 'u1' });
  h.advance(10 * 60 * 1000);
  const o = await c.post('/passkeys/register/options');
  assert.equal(o.status, 401);
  assert.equal(o.body.error.code, 'REAUTH_REQUIRED');
  assert.deepEqual(o.body.error.reauthMethods, ['password']);

  const bad = await c.post('/passkeys/reauth/password', { password: 'nope' });
  assert.equal(bad.body.error.code, 'VERIFICATION_FAILED');
  const ok = await c.post('/passkeys/reauth/password', { password: 'pw1' });
  assert.equal(ok.status, 200);
  assert.equal((await c.post('/passkeys/register/options')).status, 200);
});

test('full lifecycle: register, list (F23), sign in (F17), reauth with passkey (F26), delete (F24/F28)', async () => {
  const c = h.client();
  const auth = new SoftAuthenticator({ origin: h.origin });
  await c.post('/test/login', { userId: 'u1' });

  const reg = await addPasskey(c, auth);
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  assert.equal(reg.body.passkey.name, 'Google Password Manager');
  assert.ok(events.some((e) => e.type === 'passkey.created'));

  const list = await c.get('/passkeys/credentials');
  assert.equal(list.body.passkeys.length, 1);
  assert.equal(list.body.hasOtherSignInMethod, true);
  assert.deepEqual(list.body.reauthMethods, ['passkey', 'password']);
  assert.equal(list.body.passkeys[0].publicKey, undefined, 'no key material in summaries');

  // Sign in from a fresh browser.
  const b = h.client();
  const so = await b.post('/passkeys/signin/options');
  const sv = await b.post('/passkeys/signin/verify', { ceremonyId: so.body.ceremonyId, credential: auth.get(so.body.options) });
  assert.equal(sv.status, 200, JSON.stringify(sv.body));
  assert.equal((await b.get('/passkeys/credentials')).body.passkeys.length, 1);

  // Challenge is single-use.
  const replay = await b.post('/passkeys/signin/verify', { ceremonyId: so.body.ceremonyId, credential: auth.get(so.body.options) });
  assert.equal(replay.body.error.code, 'CEREMONY_EXPIRED');

  // Delete after the window lapses -> REAUTH_REQUIRED -> passkey reauth -> deleted.
  h.advance(10 * 60 * 1000);
  const id = list.body.passkeys[0].id;
  const d1 = await b.del(`/passkeys/credentials/${id}`);
  assert.equal(d1.body.error.code, 'REAUTH_REQUIRED');
  const ro = await b.post('/passkeys/reauth/options');
  assert.deepEqual(ro.body.options.allowCredentials.map((x) => x.id), [id]);
  const rv = await b.post('/passkeys/reauth/verify', { ceremonyId: ro.body.ceremonyId, credential: auth.get(ro.body.options) });
  assert.equal(rv.status, 200, JSON.stringify(rv.body));
  const d2 = await b.del(`/passkeys/credentials/${id}`);
  assert.equal(d2.status, 200);
  assert.equal(d2.body.wasLast, true, 'user had a password so last passkey removal is allowed with warning');
});

test('F28: the only passkey on a passkey-only account cannot be removed', async () => {
  const c = h.client();
  const auth = new SoftAuthenticator({ origin: h.origin });
  await c.post('/test/login', { userId: 'u2' });
  assert.equal((await addPasskey(c, auth)).status, 200);
  const [pk] = (await c.get('/passkeys/credentials')).body.passkeys;
  const d = await c.del(`/passkeys/credentials/${pk.id}`);
  assert.equal(d.status, 409);
  assert.equal(d.body.error.code, 'LAST_PASSKEY');

  // With a second passkey, the first can be removed.
  const auth2 = new SoftAuthenticator({ origin: h.origin, alg: -8 });
  assert.equal((await addPasskey(c, auth2, 'YubiKey')).status, 200);
  assert.equal((await c.del(`/passkeys/credentials/${pk.id}`)).status, 200);
});

test('users cannot see or delete other users’ passkeys', async () => {
  const a = h.client();
  const auth = new SoftAuthenticator({ origin: h.origin });
  await a.post('/test/login', { userId: 'u1' });
  await addPasskey(a, auth);
  const [pk] = (await a.get('/passkeys/credentials')).body.passkeys;

  const b = h.client();
  await b.post('/test/login', { userId: 'u2' });
  const d = await b.del(`/passkeys/credentials/${pk.id}`);
  assert.equal(d.status, 404);
  // And bob cannot use alice's passkey for his reauth.
  const ro = await b.post('/passkeys/reauth/options');
  const forged = auth.get({ ...ro.body.options, allowCredentials: [] }, { credentialId: pk.id });
  const rv = await b.post('/passkeys/reauth/verify', { ceremonyId: ro.body.ceremonyId, credential: forged });
  assert.equal(rv.status, 400);
});

test('password reauth is rate limited', async () => {
  const c = h.client();
  await c.post('/test/login', { userId: 'u1' });
  for (let i = 0; i < 5; i++) await c.post('/passkeys/reauth/password', { password: 'x' });
  const r = await c.post('/passkeys/reauth/password', { password: 'pw1' });
  assert.equal(r.status, 429);
});

test('unknown routes fall through to the host app (Express next())', async () => {
  const r = await fetch(h.origin + '/elsewhere');
  assert.equal(await r.text(), 'host 404');
  const f = await h.client().get('/passkeys/factors');
  assert.equal(f.body.factors.F26, true);
});
