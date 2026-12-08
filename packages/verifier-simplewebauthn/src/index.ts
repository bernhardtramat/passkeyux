import { verifyRegistrationResponse, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import {
  VerificationError,
  parseCoseKey,
  SUPPORTED_ALGS,
  type Verifier,
  type RegistrationInput,
  type AuthenticationInput,
  type VerifiedRegistration,
  type VerifiedAuthentication,
} from '@passkeyux/server';

/**
 * Extracts the exact response types SimpleWebAuthn expects, straight from its function signatures
 * Our JSON types have the same shape but type transports as string[] rather than SimpeWebAuthn's narrower union, so a cast is needed below
 */
type SwaRegistrationResponse = Parameters<typeof verifyRegistrationResponse>[0]['response'];
type SwaAuthenticationResponse = Parameters<typeof verifyAuthenticationResponse>[0]['response'];

/**
 * Runs a verification and converts any error SimpleWebAuthn throws into a VerificationError keeping the message for server logs
 * Without this, a tampered response would surface as a 500 instead of the router;s 400 VERIFICATION_FAILED
 */
const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    throw e instanceof VerificationError ? e : new VerificationError(e instanceof Error ? e.message : String(e));
  }
};

/** 
 * A function that returns an object that implements the verifier 
 * The attestation option is reserved for a future mode that trusts attestation. Currently only logged
 */
export function simpleWebAuthnVerifier({ attestation = false }: { attestation?: boolean } = {}): Verifier {
  // console.log('Using simpleWebAuthnVerifier with attestation', attestation);
  return {
    /**
     * Translates the router's input names to SimpleWebAuthn's (expectedRpID to expected RPID)
     * Copies the read-only arrays into ordinary ones which SimpleWebAuthn's types require
     * Treats an unverified result as a failure
     */
    verifyRegistration: (input: RegistrationInput) =>
      wrap(async (): Promise<VerifiedRegistration> => {
        const { verified, registrationInfo: info } = await verifyRegistrationResponse({
          response: input.response as unknown as SwaRegistrationResponse,
          expectedChallenge: input.expectedChallenge,
          expectedOrigin: [...input.expectedOrigins],
          expectedRPID: input.expectedRpId,
          requireUserVerification: input.requireUserVerification,
          // Match what the router advertises in pubKeyCredParams (SimpleWebAuthn's default omits ES384/ES512).
          supportedAlgorithmIDs: [...SUPPORTED_ALGS],
        });
        if (!verified || !info) throw new VerificationError('registration not verified');

        /**
         * Maps SimpleWebAuthn's result onto the built-in-verifier's shape
         * publicKey: SimpleWebAuthn returns CODE bytes; encoding them as base64url gives exactly the format the built-in verifier stores. Passkeys registerewd under either verifier work with the other
         * alg: SimpleWebAuthn doesn't return the algorithm, so its read from the COSE key
         * backupEligible: SimpleWebAuthn calls this credentialDeviceType; multiDevice means the BE flag was set
         * transports: SimpleWebAuthn's value, falling back to what the browser reported
         */
        const { credential } = info;
        return {
          credentialId: credential.id,
          publicKey: isoBase64URL.fromBuffer(credential.publicKey), // COSE_Key, same format as the built-in verifier
          alg: parseCoseKey(credential.publicKey).alg,
          signCount: credential.counter,
          aaguid: info.aaguid,
          backupEligible: info.credentialDeviceType === 'multiDevice',
          backedUp: info.credentialBackedUp,
          userVerified: info.userVerified,
          transports: (credential.transports as string[] | undefined) ?? input.response.response.transports ?? [],
          attestationFormat: info.fmt,
          // VerifiedRegistration types this as the literal `false`; widen it if you enable attestation trust.
          attestationVerified: false,
        };
      }),

    verifyAuthentication: (input: AuthenticationInput) =>
      wrap(async (): Promise<VerifiedAuthentication> => {
        const { credential: stored, response } = input;

        /**
         * stored is the passkey the router looked up. Before calling SimpleWebAuthn, the adapter enforces the owner check the built-in verifier
         * If the authenticator names and account, it must match the passkey's account
         */
        const uh = response.response.userHandle;
        if (uh && uh !== stored.userHandle) throw new VerificationError('userHandle does not match credential owner');

        /**
         * Passes the stored credential in SimpleWebAuthn's format
         * The base64url key decoded back to bytes and the counter
         * SimpleWebAuthn checks the challenge, origin, RP ID, flags, signature and counter
         */
        const { verified, authenticationInfo: info } = await verifyAuthenticationResponse({
          response: response as unknown as SwaAuthenticationResponse,
          expectedChallenge: input.expectedChallenge,
          expectedOrigin: [...input.expectedOrigins],
          expectedRPID: input.expectedRpId,
          requireUserVerification: input.requireUserVerification,
          credential: {
            id: stored.id,
            publicKey: isoBase64URL.toBuffer(stored.publicKey),
            counter: stored.signCount,
          },
        });
        if (!verified) throw new VerificationError('authentication not verified');

        /** Returns the same fields as the built-in verifier for the router to save */
        return {
          credentialId: stored.id,
          newSignCount: info.newCounter,
          userVerified: info.userVerified,
          backedUp: info.credentialBackedUp,
        };
      }),
  };
}
