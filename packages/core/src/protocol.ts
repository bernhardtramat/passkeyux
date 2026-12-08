/**
 * Type definitions that describe the JSON that flows between 
 * the browser package and the server
 */

export type Base64URL = string;

/** 
 * How a passkey is referred to in options
 * Used in excludeCredential and allowCredential lists
 * transports hints at how to reach it (usb, nfc, ble, internal, hybrid)
 */
export interface CredentialDescriptorJSON {
  type: 'public-key';
  id: Base64URL;
  transports?: string[];
}

/** 
 * The JSON form of PublicKeyCredentailCreationOptions which the server sends to start registration 
 * rp: The relying party (the site)
 * user: The user handle (random bytes, base64url)
 * challenge: Random bytes the authenticator signs proving the  response is fresh
 * pubKeyCredParams: The signature algorithms the server accepts (COSE numbers)
 * timeout: How long the browser prompt may stay open before the server gives up
 * excludeCredentials: A list of passkeys the user already has, to avoid duplicates
 * authenticatorSelection: How the server wants the authenticator to behave
 * attestation: Whether the server wants proof of the authenticator's make and model
 * hints: A newer WebAuthn field telling the browser which UI to lead with
 * extensions: Extra data the server wants the authenticator to return 
 */
export interface CreationOptionsJSON {
  rp: { id: string; name: string }; 
  user: { id: Base64URL; name: string; displayName: string };
  challenge: Base64URL;
  pubKeyCredParams: { type: 'public-key'; alg: number }[]; 
  timeout?: number; 
  excludeCredentials?: CredentialDescriptorJSON[];
  authenticatorSelection?: { 
    authenticatorAttachment?: 'platform' | 'cross-platform';
    residentKey?: 'discouraged' | 'preferred' | 'required';
    requireResidentKey?: boolean;
    userVerification?: 'discouraged' | 'preferred' | 'required';
  };
  attestation?: 'none' | 'indirect' | 'direct' | 'enterprise'; 
  hints?: ('security-key' | 'client-device' | 'hybrid')[]; 
  extensions?: Record<string, unknown>; 
}

/** The JSON form of PublicKeyCredentialRequestOptions sent to the start sign-in or reauthentication */
export interface RequestOptionsJSON {
  challenge: Base64URL;
  timeout?: number;
  rpId?: string;
  allowCredentials?: CredentialDescriptorJSON[];
  userVerification?: 'discouraged' | 'preferred' | 'required';
  hints?: ('security-key' | 'client-device' | 'hybrid')[];
  extensions?: Record<string, unknown>;
}

/** 
 * The JSON form of the response the browser returns after creating a passkey 
 * clientDataJSON: The data the browser signed (type, challenge, origin)
 * attestationObject: CBOR containing the authenticator data and the new public key
 * transports: How the authenticator can be reached (usb, nfc, ble, internal, hybrid)
 */
export interface RegistrationResponseJSON {
  id: Base64URL;
  rawId: Base64URL;
  type: 'public-key';
  response: {
    clientDataJSON: Base64URL; 
    attestationObject: Base64URL; 
    transports?: string[]; 
  };
  authenticatorAttachment?: 'platform' | 'cross-platform' | null;
  clientExtensionResults?: Record<string, unknown>;
}

/** 
 * The JSON the browser returns after signing in  
 * signature: the authenticator's signature over authenticatorData and clientDataJSON
 * userHandle: names the account the passkey belongs to
 */
export interface AuthenticationResponseJSON {
  id: Base64URL;
  rawId: Base64URL;
  type: 'public-key';
  response: {
    clientDataJSON: Base64URL;
    authenticatorData: Base64URL;
    signature: Base64URL; // The
    userHandle?: Base64URL | null;
  };
  authenticatorAttachment?: 'platform' | 'cross-platform' | null;
  clientExtensionResults?: Record<string, unknown>;
}

/** Server responses for option endpoints carry a ceremony id that binds the challenge. */
export interface OptionsEnvelope<T> {
  ceremonyId: string;
  options: T;
}

/** 
 * A passkey as shown in the management UI (F23). Never contains key material. 
 * backedUp: supports the synced vs this device only tag
 */
export interface PasskeySummary {
  id: Base64URL;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  backedUp: boolean;
  backupEligible: boolean;
  transports: string[];
  authenticatorAttachment: 'platform' | 'cross-platform' | null;
}

/**
 * Returned by the GET /credentials endpoint, which lists all the passkeys for the signed-in account.
 * hasOtherSignInMethod: whether the account can still sign in without any passkey (supports F28).
 * reauthMethods: Reauthentication methods the server accepts (F13/F26).
 */
export interface PasskeyListResponse {
  passkeys: PasskeySummary[];
  hasOtherSignInMethod: boolean;
  reauthMethods: ReauthMethod[];
}

export type ReauthMethod = 'passkey' | 'password';

/** A list of machine-readable error codes */
export type ErrorCode =
  | 'NOT_SIGNED_IN'
  | 'REAUTH_REQUIRED'
  | 'LAST_PASSKEY'
  | 'NOT_FOUND'
  | 'CEREMONY_EXPIRED'
  | 'VERIFICATION_FAILED'
  | 'ALREADY_REGISTERED'
  | 'BAD_REQUEST'
  | 'METHOD_NOT_ALLOWED'
  | 'RATE_LIMITED'
  | 'INTERNAL';

/** 
 * Defines structure of the error response 
 * reauthMethods: only present on REAUTH_REQUIRED
 */
export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    reauthMethods?: ReauthMethod[];
  };
}

/** The URL path the commponents call when no api attribute is given */
export const DEFAULT_API_BASE = '/passkeys';
