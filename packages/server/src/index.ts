/**
 * The package's public surface.
 * Each line re-exports a chosen set of names from one file anything not listed stays internal
 * type esports are erased at compile time: they exist only for TypeScript users
 * The CBOR and COSE helpers are exported so other verifiers can re-use them
 */
export {
  createPasskeyRouter,
  CSRF_HEADER,
  HttpError,
  type PasskeyRouter,
  type PasskeyRouterOptions,
  type PasskeyUser,
  type PasskeyEvent,
  type SessionAdapter,
} from './router.js';
export { expressSessionAdapter } from './session.js';
export {
  MemoryPasskeyStore,
  MemoryCeremonyStore,
  type PasskeyStore,
  type PasskeyRecord,
  type CeremonyStore,
  type Ceremony,
} from './stores.js';
export {
  builtinVerifier,
  verifyRegistration,
  verifyAuthentication,
  parseAuthenticatorData,
  VerificationError,
  type Verifier,
  type RegistrationInput,
  type AuthenticationInput,
  type VerifiedRegistration,
  type VerifiedAuthentication,
} from './verify.js';
export { decodeCbor } from './cbor.js';
export { parseCoseKey, COSE_ALG, SUPPORTED_ALGS } from './cose.js';
