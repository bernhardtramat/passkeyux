/**
 * This is the built-in WebAuthn verifier
 * It decides whether a registration or sign-in response is genuine
 * Every check here maps to a step in the WebAuthn Level 3 specification
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  fromBase64Url,
  toBase64Url,
  formatAaguid,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@passkeyux/core';
import { decodeCbor, decodeCborPrefix, type CborValue } from './cbor.js';
import { parseCoseKey, verifySignature } from './cose.js';

/**
 * VerificationError: the one error type for "this response is not valid"
 * The router turns it into a 400 response without revealing the detailed reason to the browser
 */
export class VerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VerificationError';
  }
}

/** A shorthand whose return type never tells TypeScript code after it is unreachable */
const fail = (msg: string): never => {
  throw new VerificationError(msg);
};

/** Hashes bytes and returns a Uint8Array */
const sha256 = (data: Uint8Array) => new Uint8Array(createHash('sha256').update(data).digest());

/** A constant-time equality. The length check comes first because timingSafeEqual throws on different lengths */
function eq(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 
 * Decodes a field from the browser's JSON 
 * Used fro every binray field, so untrusted input is validated in one place
 */
function b64(field: unknown, name: string): Uint8Array {
  if (typeof field !== 'string') fail(`${name} missing`);
  try {
    return fromBase64Url(field as string);
  } catch {
    return fail(`${name} is not base64url`);
  }
}

/**
 * The bits of the authenticator data's flags byte
 * FLAG_UP: User present (someone touched or approved)
 * FLAG_UV: User verified (biometric or PIN)
 * FLAG_BE: Backup eligble (the passkey can sync)
 * FLAG_BS: Backup state (it has synced)
 * FLAG_AT: Attested credential data present (registration only)
 * FLAG_ED: Extension data present
 */
export const FLAG_UP = 0x01;
export const FLAG_UV = 0x04;
export const FLAG_BE = 0x08;
export const FLAG_BS = 0x10;
export const FLAG_AT = 0x40;
export const FLAG_ED = 0x80;

/** The decoded authenticator data */
export interface ParsedAuthData {
  rpIdHash: Uint8Array;
  flags: number;
  signCount: number;
  userPresent: boolean;
  userVerified: boolean;
  backupEligible: boolean;
  backedUp: boolean;
  attested?: { aaguid: string; credentialId: Uint8Array; publicKey: Uint8Array };
}

/** 
 * 37 bytes is the minimum length of WebAuthn authetncator data
 * 32 bytes: SHA-256 hash of the relying party ID
 * 1 byte: Bit flags, including user presence (UP) and user verification (UV)
 * 4 bytes: Unsigned signature counter
 */
export function parseAuthenticatorData(data: Uint8Array): ParsedAuthData {
  if (data.length < 37) fail('authenticatorData too short');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const flags = data[32]!;
  const out: ParsedAuthData = {
    rpIdHash: data.slice(0, 32),
    flags,
    signCount: view.getUint32(33),
    userPresent: !!(flags & FLAG_UP),
    userVerified: !!(flags & FLAG_UV),
    backupEligible: !!(flags & FLAG_BE),
    backedUp: !!(flags & FLAG_BS),
  };
  let pos = 37;
  /**
   * When the AT flag is set:
   * 16 bytes: AAGUID
   * 2 bytes: Credential ID and the CBOR-encoded public key
   * The credential ID is capped at 1023 bytes as the spec requires
   */
  if (flags & FLAG_AT) {
    if (data.length < pos + 18) fail('attestedCredentialData truncated');
    const aaguid = formatAaguid(data.subarray(pos, pos + 16));
    pos += 16;
    const idLen = view.getUint16(pos);
    pos += 2;
    if (idLen > 1023 || data.length < pos + idLen) fail('credentialId length invalid');
    const credentialId = data.slice(pos, pos + idLen);
    pos += idLen;
    const { offset } = decodeCborPrefix(data, pos);
    const publicKey = data.slice(pos, offset);
    pos = offset;
    out.attested = { aaguid, credentialId, publicKey };
  }
  /** Extension data if present is skipped */
  if (flags & FLAG_ED) {
    pos = decodeCborPrefix(data, pos).offset;
  }
  /** Any bytes left over mean the data is malformed, so it is rejected */
  if (pos !== data.length) fail('authenticatorData has trailing bytes');
  return out;
}

/** Written by the browser. It records what the browser was asked to do and on what page */
interface ClientData {
  type: string;
  challenge: string;
  origin: string;
  crossOrigin?: boolean;
}

/**
 * Verifies the client data
 * type: must be webauthn.create for registration and webauthn.get for sign-in so a sign-in response can't be replayed for registration
 * challenge: must match the one the server issued, compared as bytes in constant time
 * origin: must be one of the site's configured origin. This is what makes passkeys ohishing resistant
 * crossOrigin == true means the ceremony ran inside an iframe on another site, then it is refused
 */
function checkClientData(
  raw: Uint8Array,
  type: 'webauthn.create' | 'webauthn.get',
  expectedChallenge: string,
  expectedOrigins: readonly string[],
): ClientData {
  let cd: ClientData;
  try {
    cd = JSON.parse(new TextDecoder().decode(raw)) as ClientData;
  } catch {
    return fail('clientDataJSON is not valid JSON');
  }
  if (cd.type !== type) fail(`clientData.type must be ${type}`);
  if (typeof cd.challenge !== 'string' || !eq(b64(cd.challenge, 'challenge'), b64(expectedChallenge, 'expectedChallenge')))
    fail('challenge mismatch');
  if (!expectedOrigins.includes(cd.origin)) fail(`origin ${cd.origin} not allowed`);
  if (cd.crossOrigin === true) fail('cross-origin ceremonies are not allowed');
  return cd;
}

/**
 * The authenticator's RP ID hash must equal SHA-256 of the site's RP ID (the passkey was made for this site) 
 * The user presence flag must be set
 * If the policy requires it, the user-verification flag must be set
 * Backed up without backup-eligible is impossible per the spec, so it signals a broken or fake authenticator
 */
function checkRp(auth: ParsedAuthData, rpId: string, requireUV: boolean) {
  if (!eq(auth.rpIdHash, sha256(new TextEncoder().encode(rpId)))) fail('rpIdHash mismatch');
  if (!auth.userPresent) fail('user presence flag not set');
  if (requireUV && !auth.userVerified) fail('user verification required but not performed');
  if (auth.backedUp && !auth.backupEligible) fail('invalid backup flags (BS without BE)');
}

/** Definitions of what the router hands to a verifier for registration */
export interface RegistrationInput {
  response: RegistrationResponseJSON;
  expectedChallenge: string;
  expectedOrigins: readonly string[];
  expectedRpId: string;
  requireUserVerification: boolean;
}

/** Definitions of what a verifier must return for a valid registration */
export interface VerifiedRegistration {
  credentialId: string;
  publicKey: string; // base64url COSE_Key
  alg: number;
  signCount: number;
  aaguid: string;
  backupEligible: boolean;
  backedUp: boolean;
  userVerified: boolean;
  transports: string[];
  attestationFormat: string;
  /** TODO: The built-in verifier does not validate attestation statements (attestation: 'none' is requested). */
  attestationVerified: false;
}

/** Definitions of what the router hands to a verifier for authentication */
export interface AuthenticationInput {
  response: AuthenticationResponseJSON;
  expectedChallenge: string;
  expectedOrigins: readonly string[];
  expectedRpId: string;
  requireUserVerification: boolean;
  credential: { id: string; publicKey: string; signCount: number; userHandle: string };
}

/** Definitions of what a verifier must return for a valid authentication */
export interface VerifiedAuthentication {
  credentialId: string;
  newSignCount: number;
  userVerified: boolean;
  backedUp: boolean;
}

/** Swap in another implementation (e.g. one backed by @simplewebauthn/server). */
export interface Verifier {
  verifyRegistration(input: RegistrationInput): Promise<VerifiedRegistration>;
  verifyAuthentication(input: AuthenticationInput): Promise<VerifiedAuthentication>;
}

/**
 * The id and rawId must describe the same credential
 * Client data must say webauthn.create, carry the right challenge and come from an allowed origin
 * The attestation object is a CBOR map with three keys:
 * * fmt: the attestation format (if the format is none, the statement must be empty)
 * * attStmt: the attestation statement
 * * authData: the authenticator data (check the presence, verification, and backup flags) 
 */
export async function verifyRegistration(input: RegistrationInput): Promise<VerifiedRegistration> {
  const { response } = input;
  if (!response || response.type !== 'public-key') fail('credential.type must be public-key');
  const rawId = b64(response.rawId, 'rawId');
  if (response.id !== toBase64Url(rawId)) fail('id does not match rawId');

  checkClientData(b64(response.response?.clientDataJSON, 'clientDataJSON'), 'webauthn.create', input.expectedChallenge, input.expectedOrigins);

  let att: CborValue;
  try {
    att = decodeCbor(b64(response.response.attestationObject, 'attestationObject'));
  } catch (e) {
    return fail(`attestationObject is not valid CBOR: ${(e as Error).message}`);
  }
  if (!(att instanceof Map)) return fail('attestationObject must be a map');
  const fmt = att.get('fmt');
  const attStmt = att.get('attStmt');
  const authDataBytes = att.get('authData');
  if (typeof fmt !== 'string') fail('attestation fmt missing');
  if (!(authDataBytes instanceof Uint8Array)) return fail('authData missing');
  if (fmt === 'none' && !(attStmt instanceof Map && attStmt.size === 0)) fail('fmt "none" requires an empty attStmt');

  const auth = parseAuthenticatorData(authDataBytes);
  checkRp(auth, input.expectedRpId, input.requireUserVerification);
  /** Registration must include the new credential (AT flag) */
  if (!auth.attested) return fail('attested credential data missing');
  /** The credential ID inside the signed authData must equal the one the browser reported */
  if (!eq(auth.attested.credentialId, rawId)) fail('credentialId in authData does not match rawId');

  /** The public key must parse into a supported algorithm and curve */
  let parsedKey;
  try {
    parsedKey = parseCoseKey(auth.attested.publicKey);
  } catch (e) {
    return fail((e as Error).message);
  }

  /** Transports is an untrusted browser input: keep only the strings, at most 8, so nothing odd gets stored */
  const transports = Array.isArray(response.response.transports)
    ? response.response.transports.filter((t): t is string => typeof t === 'string').slice(0, 8)
    : [];

  return {
    credentialId: response.id,
    publicKey: toBase64Url(auth.attested.publicKey),
    alg: parsedKey.alg,
    signCount: auth.signCount,
    aaguid: auth.attested.aaguid,
    backupEligible: auth.backupEligible,
    backedUp: auth.backedUp,
    userVerified: auth.userVerified,
    transports,
    attestationFormat: fmt as string,
    attestationVerified: false,
  };
}

/** Verifies the authentication data */
export async function verifyAuthentication(input: AuthenticationInput): Promise<VerifiedAuthentication> {
  /** The response must be for the stored credential the router looked up */
  const { response, credential } = input;
  if (!response || response.type !== 'public-key') fail('credential.type must be public-key');
  const rawId = b64(response.rawId, 'rawId');
  if (response.id !== toBase64Url(rawId)) fail('id does not match rawId');
  if (response.id !== credential.id) fail('credential id mismatch');
  /** Client data must say webauthn.get with the right challenge and origin */
  const clientDataRaw = b64(response.response?.clientDataJSON, 'clientDataJSON');
  checkClientData(clientDataRaw, 'webauthn.get', input.expectedChallenge, input.expectedOrigins);
  /** Client data must have the right RP ID and flags */
  const authDataRaw = b64(response.response.authenticatorData, 'authenticatorData');
  const auth = parseAuthenticatorData(authDataRaw);
  checkRp(auth, input.expectedRpId, input.requireUserVerification);
  /** If the authenticator names an account (user handle), it must be the account this passkey was registered to */
  const userHandle = response.response.userHandle;
  if (userHandle != null && userHandle !== '' && userHandle !== credential.userHandle) fail('userHandle does not match credential owner');
  /**
   * Authenticator signs authenticatorData followed by SHA-256
   * The stored COSE key is parsed and the signature is verified
   */
  const signed = new Uint8Array(authDataRaw.length + 32);
  signed.set(authDataRaw, 0);
  signed.set(sha256(clientDataRaw), authDataRaw.length);

  let ok = false;
  try {
    ok = verifySignature(parseCoseKey(fromBase64Url(credential.publicKey)), signed, b64(response.response.signature, 'signature'));
  } catch (e) {
    fail(`signature check failed: ${(e as Error).message}`);
  }
  if (!ok) fail('signature invalid');

  /**
   * Hardware authenticator increment a counter on every use
   * If the new value isn't higher than the store one, the authenticator may have been cloned so sign is is denied
   * Synced passkeys always report 0; when both values are o the check is skipped
   */
  if ((auth.signCount !== 0 || credential.signCount !== 0) && auth.signCount <= credential.signCount) {
    fail('signature counter did not increase (possible cloned authenticator)');
  }

  /** Return the new counter and flags for the router to save */
  return {
    credentialId: credential.id,
    newSignCount: auth.signCount,
    userVerified: auth.userVerified,
    backedUp: auth.backedUp,
  };
}

/** builtinVerifier packages both functions as a Verifier */
export const builtinVerifier: Verifier = { verifyRegistration, verifyAuthentication };
