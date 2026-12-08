// Type-level check of the published `passkeyux` package: every subpath resolves
// through package.json "exports" and its declarations, with no '@passkeyux/*' left.
import { FACTORS, type FactorId, type PasskeySummary } from 'passkeyux';
import { createPasskeyRouter, expressSessionAdapter, type Verifier } from 'passkeyux/server';
import { PasskeyClient, setReauthHandler, auditFactors } from 'passkeyux/elements';
import { PasskeyManager, usePasskeys } from 'passkeyux/react';
import { PasskeyUX, usePasskeySupport } from 'passkeyux/vue';
import { simpleWebAuthnVerifier } from 'passkeyux/simplewebauthn';

const id: FactorId = FACTORS[0]!.id;
const verifier: Verifier = simpleWebAuthnVerifier();
const router = createPasskeyRouter({
  rpId: 'localhost',
  rpName: 'Type check',
  origins: 'http://localhost:3000',
  session: expressSessionAdapter(),
  verifier,
  getUser: () => null,
  onSignIn: () => {},
});
const summaries: PasskeySummary[] = [];
void [id, router, summaries, PasskeyClient, setReauthHandler, auditFactors, PasskeyManager, usePasskeys, PasskeyUX, usePasskeySupport];
