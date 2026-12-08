import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyRegistration, verifyAuthentication, decodeCbor, VerificationError } from '@passkeyux/server';
import { toBase64Url } from '@passkeyux/core';
import { SoftAuthenticator } from '../helpers/soft-authenticator.mjs';

const rpId = 'example.com';
const origin = 'https://example.com';
const challenge = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
const creationOptions = (c = challenge()) => ({ challenge: c, rp: { id: rpId, name: 'Ex' }, user: { id: toBase64Url(new Uint8Array(32).fill(7)), name: 'a', displayName: 'a' } });

async function register(auth, tamper) {
  const opts = creationOptions();
  const response = auth.create(opts, tamper);
  return verifyRegistration({ response, expectedChallenge: opts.challenge, expectedOrigins: [origin], expectedRpId: rpId, requireUserVerification: true });
}

for (const [name, alg] of [['ES256', -7], ['EdDSA', -8], ['RS256', -257]]) {
  test(`registration + authentication round-trip (${name})`, async () => {
    const auth = new SoftAuthenticator({ alg, origin });
    const reg = await register(auth);
    assert.equal(reg.alg, alg);
    assert.equal(reg.aaguid, 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4');
    assert.equal(reg.backupEligible, true);
    assert.equal(reg.backedUp, true);
    assert.deepEqual(reg.transports, ['internal', 'hybrid']);

    const c = challenge();
    const response = auth.get({ challenge: c, rpId });
    const res = await verifyAuthentication({
      response, expectedChallenge: c, expectedOrigins: [origin], expectedRpId: rpId, requireUserVerification: true,
      credential: { id: reg.credentialId, publicKey: reg.publicKey, signCount: reg.signCount, userHandle: toBase64Url(new Uint8Array(32).fill(7)) },
    });
    assert.equal(res.userVerified, true);
  });
}

test('registration rejects wrong origin, challenge, rpId, type and missing UV', async () => {
  const auth = new SoftAuthenticator({ origin });
  await assert.rejects(register(auth, { origin: 'https://evil.example' }), /origin/);
  await assert.rejects(register(auth, { challenge: toBase64Url(new Uint8Array(32)) }), /challenge/);
  await assert.rejects(register(auth, { rpId: 'evil.example' }), /rpIdHash/);
  await assert.rejects(register(auth, { type: 'webauthn.get' }), /type/);
  await assert.rejects(register(auth, { flags: 0x01 | 0x40 }), /user verification/);
  await assert.rejects(register(auth, { flags: 0x04 | 0x40 }), /presence/);
  await assert.rejects(register(auth, { flags: 0x01 | 0x04 | 0x10 | 0x40 }), /backup flags/);
});

test('authentication rejects bad signature, foreign userHandle and replayed counter', async () => {
  const auth = new SoftAuthenticator({ origin, counter: 5 });
  const reg = await register(auth);
  const cred = { id: reg.credentialId, publicKey: reg.publicKey, signCount: reg.signCount, userHandle: toBase64Url(new Uint8Array(32).fill(7)) };
  const run = (tamper, credential = cred) => {
    const c = challenge();
    return verifyAuthentication({ response: auth.get({ challenge: c, rpId }, { tamper }), expectedChallenge: c, expectedOrigins: [origin], expectedRpId: rpId, requireUserVerification: true, credential });
  };
  await assert.rejects(run({ badSignature: true }), VerificationError);
  await assert.rejects(run({ userHandle: 'AAAA' }), /userHandle/);
  await assert.rejects(run({}, { ...cred, signCount: 1000 }), /counter/);
  const ok = await run({});
  assert.ok(ok.newSignCount > 5);
});

test('CBOR decoder rejects trailing bytes and truncated input', () => {
  assert.throws(() => decodeCbor(new Uint8Array([0x01, 0x02])), /Trailing/);
  assert.throws(() => decodeCbor(new Uint8Array([0x58, 0x05, 0x01])), /end/);
  assert.deepEqual(decodeCbor(new Uint8Array([0x82, 0x01, 0x20])), [1, -1]);
});
