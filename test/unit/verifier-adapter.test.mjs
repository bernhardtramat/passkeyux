// Runs the same accept/reject scenarios through every Verifier implementation,
// so the SimpleWebAuthn adapter is held to the built-in verifier's behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtinVerifier, VerificationError } from '@passkeyux/server';
import { toBase64Url } from '@passkeyux/core';
import { SoftAuthenticator } from '../helpers/soft-authenticator.mjs';

const verifiers = [['builtin', builtinVerifier]];
try {
  const { simpleWebAuthnVerifier } = await import('@passkeyux/verifier-simplewebauthn');
  verifiers.push(['simplewebauthn', simpleWebAuthnVerifier()]);
} catch (e) {
  console.warn('[skip] SimpleWebAuthn adapter not available:', e.message);
}

const rpId = 'example.com';
const origin = 'https://example.com';
const userHandle = toBase64Url(new Uint8Array(32).fill(7));
const challenge = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
const base = { expectedOrigins: [origin], expectedRpId: rpId, requireUserVerification: true };

for (const [vname, verifier] of verifiers) {
  const register = (auth, tamper) => {
    const opts = { challenge: challenge(), rp: { id: rpId, name: 'Ex' }, user: { id: userHandle, name: 'a', displayName: 'a' } };
    return verifier.verifyRegistration({ ...base, response: auth.create(opts, tamper), expectedChallenge: opts.challenge });
  };
  const authenticate = (auth, reg, { tamper, credential } = {}) => {
    const c = challenge();
    return verifier.verifyAuthentication({
      ...base,
      response: auth.get({ challenge: c, rpId }, { tamper }),
      expectedChallenge: c,
      credential: credential ?? { id: reg.credentialId, publicKey: reg.publicKey, signCount: reg.signCount, userHandle },
    });
  };

  for (const [aname, alg] of [['ES256', -7], ['EdDSA', -8], ['RS256', -257]]) {
    test(`[${vname}] round-trip ${aname} returns the same shape as the built-in verifier`, async () => {
      const auth = new SoftAuthenticator({ alg, origin });
      const reg = await register(auth);
      assert.equal(reg.alg, alg);
      assert.equal(reg.aaguid, 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4');
      assert.equal(reg.backupEligible, true);
      assert.equal(reg.backedUp, true);
      assert.equal(reg.attestationFormat, 'none');
      assert.deepEqual(reg.transports, ['internal', 'hybrid']);
      assert.match(reg.publicKey, /^[A-Za-z0-9_-]+$/, 'base64url COSE key');
      const res = await authenticate(auth, reg);
      assert.equal(res.credentialId, reg.credentialId);
      assert.equal(res.userVerified, true);
    });
  }

  test(`[${vname}] rejects tampered registrations with VerificationError`, async () => {
    const auth = new SoftAuthenticator({ origin });
    for (const tamper of [
      { origin: 'https://evil.example' },
      { challenge: toBase64Url(new Uint8Array(32)) },
      { rpId: 'evil.example' },
      { type: 'webauthn.get' },
      { flags: 0x01 | 0x40 }, // no UV
    ]) {
      await assert.rejects(register(auth, tamper), VerificationError, JSON.stringify(tamper));
    }
  });

  test(`[${vname}] rejects bad signature, foreign userHandle and counter replay`, async () => {
    const auth = new SoftAuthenticator({ origin, counter: 5 });
    const reg = await register(auth);
    await assert.rejects(authenticate(auth, reg, { tamper: { badSignature: true } }), VerificationError);
    await assert.rejects(authenticate(auth, reg, { tamper: { userHandle: 'AAAA' } }), VerificationError);
    await assert.rejects(
      authenticate(auth, reg, { credential: { id: reg.credentialId, publicKey: reg.publicKey, signCount: 1000, userHandle } }),
      VerificationError,
    );
    await assert.rejects(authenticate(auth, reg, { tamper: { origin: 'https://evil.example' } }), VerificationError);
    const ok = await authenticate(auth, reg);
    assert.ok(ok.newSignCount > 5);
  });
}
