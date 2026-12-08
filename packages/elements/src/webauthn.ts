import {
  fromBase64Url,
  toBase64Url,
  type AuthenticationResponseJSON,
  type CreationOptionsJSON,
  type RegistrationResponseJSON,
  type RequestOptionsJSON,
} from '@passkeyux/core';

/**
 * PKC() returns the browser's PublicKeyCredential class 
 * or undefined where WebAuthn doesn't exist. It's a function
 * so it is looked up when called which is safe during server-side rendering
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const PKC = (): any => (globalThis as any).PublicKeyCredential;

/**
 * Checking whether WebAuthn is supported
 * True only if both webAuthn class and navigator.credentials.create exist
 */
export function isWebAuthnSupported(): boolean {
  return typeof PKC() === 'function' && !!navigator.credentials?.create;
}

/**
 * Checks if the browser supports passkey autofill
 * Any error or missing method means autofill is not available, so we return false
 */
export async function isConditionalMediationAvailable(): Promise<boolean> {
  try {
    return isWebAuthnSupported() && typeof PKC().isConditionalMediationAvailable === 'function'
      ? await PKC().isConditionalMediationAvailable()
      : false;
  } catch {
    return false;
  }
}

/** The server sends JSON with base64url strings but navigator.credentials.create needs Arraybuffers */
const buf = (s: string) => fromBase64Url(s).buffer as ArrayBuffer;

/**
 * Newer browsers have parseCreationOptionsFromJSON which does the conversion
 * natively; it is used when present
 * ---------------
 * Otherwise the three binary fields (challenge, user id, excluded credential ids)
 * are decoded by hand, and everything else is passed through
 */
export function toCreationOptions(j: CreationOptionsJSON): PublicKeyCredentialCreationOptions {
  if (typeof PKC()?.parseCreationOptionsFromJSON === 'function') return PKC().parseCreationOptionsFromJSON(j);
  return {
    ...(j as any),
    challenge: buf(j.challenge),
    user: { ...j.user, id: buf(j.user.id) },
    excludeCredentials: j.excludeCredentials?.map((c) => ({ ...c, id: buf(c.id) })) as any,
  };
}

export function toRequestOptions(j: RequestOptionsJSON): PublicKeyCredentialRequestOptions {
  if (typeof PKC()?.parseRequestOptionsFromJSON === 'function') return PKC().parseRequestOptionsFromJSON(j);
  return {
    ...(j as any),
    challenge: buf(j.challenge),
    allowCredentials: j.allowCredentials?.map((c) => ({ ...c, id: buf(c.id) })) as any,
  };
}

/**
 * The registered crednetial holds binary data in ArraBuffers that must become base64url string for JSON transport
 * Modern browsers provide credential.toJSON(); otherwise each field is encoded manually
 */
export function registrationToJSON(cred: PublicKeyCredential): RegistrationResponseJSON {
  if (typeof (cred as any).toJSON === 'function') return (cred as any).toJSON();
  const r = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: toBase64Url(cred.rawId),
    type: 'public-key',
    response: {
      clientDataJSON: toBase64Url(r.clientDataJSON),
      attestationObject: toBase64Url(r.attestationObject),
      transports: typeof r.getTransports === 'function' ? r.getTransports() : [],
    },
    authenticatorAttachment: (cred.authenticatorAttachment as any) ?? null,
    clientExtensionResults: cred.getClientExtensionResults() as Record<string, unknown>,
  };
}

export function authenticationToJSON(cred: PublicKeyCredential): AuthenticationResponseJSON {
  if (typeof (cred as any).toJSON === 'function') return (cred as any).toJSON();
  const r = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: toBase64Url(cred.rawId),
    type: 'public-key',
    response: {
      clientDataJSON: toBase64Url(r.clientDataJSON),
      authenticatorData: toBase64Url(r.authenticatorData),
      signature: toBase64Url(r.signature),
      userHandle: r.userHandle ? toBase64Url(r.userHandle) : null,
    },
    authenticatorAttachment: (cred.authenticatorAttachment as any) ?? null,
    clientExtensionResults: cred.getClientExtensionResults() as Record<string, unknown>,
  };
}

/**
 * Browsers allow only one WebAuthn request per page at a time
 * pending remembers the current one and whether it is a background autofill request
 * CEREMONY_IDLE_EVENT: a window event fired when a visible request finishes, so autofill can restart
 */
let pending: { controller: AbortController; conditional: boolean } | null = null;
export const CEREMONY_IDLE_EVENT = 'passkeyux:idle';

/**
 * Every WebAuthn call goes through here. 
 * If another request is pending, there are two cases:
 * Either a new autofill request while a modal prompt is open (the user clicked a button) is refused with an AbortError (This rule was added Nov 17:if the 
 * autofill request's options call was slow, it could start after the user clicked the button and cancel their prompt. The refusal is silent and autofill restarts on the idle event)
 * Or the pending request is cancelled. Typically that is the background autofill request when ther user clicks "Sign in with a passkey"
 */
export async function runCeremony<T>(conditional: boolean, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (pending) {
    if (conditional && !pending.conditional) throw new DOMException('A passkey prompt is already open', 'AbortError');
    pending.controller.abort(new DOMException('Superseded by another passkey request', 'AbortError'));
  }
  const entry = { controller: new AbortController(), conditional };
  pending = entry;
  try { /** Runs a new call with a fresh abort signal */
    return await fn(entry.controller.signal);
  } finally { /** Clears pending only if it's the same request */
    if (pending === entry) pending = null;
    /** After a modal call it fires the idle event on the next microtask, telling the autofill field to start listening again */
    if (!conditional) queueMicrotask(() => window.dispatchEvent(new Event(CEREMONY_IDLE_EVENT)));
  }
}

/**
 * Cancels a pending autofill request only
 * Used when the username fields is removed from the page
 */
export function abortConditional() {
  if (pending?.conditional) {
    pending.controller.abort(new DOMException('Conditional request cancelled', 'AbortError'));
    pending = null;
  }
}

/** 
 * True for errors that mean "the user closed the prompt": show nothing. 
 * NotAllowedError is what browsers throw when the user closes the passkey prompt or it timesout
 * AbortError is our own cancellation of a pending request when a new one starts. It is also thrown by the browser if the user clicks "Cancel" on a conditional autofill prompt
 */
export function isUserCancellation(err: unknown): boolean {
  return err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError');
}
