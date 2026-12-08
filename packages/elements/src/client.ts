import {
  DEFAULT_API_BASE,
  type ErrorBody,
  type ErrorCode,
  type OptionsEnvelope,
  type CreationOptionsJSON,
  type RequestOptionsJSON,
  type PasskeyListResponse,
  type PasskeySummary,
  type ReauthMethod,
} from '@passkeyux/core';
import {
  authenticationToJSON,
  registrationToJSON,
  runCeremony,
  toCreationOptions,
  toRequestOptions,
} from './webauthn.js';
import { openReauthDialog } from './elements/reauth-dialog.js';

/**
 * PasskeyApierror: an error response from the server carrying the HTTP status code, the error code, message and allowed methods for reauthentication
 */
export class PasskeyApiError extends Error {
  constructor(public status: number, public code: ErrorCode, message: string, public reauthMethods: ReauthMethod[] = []) {
    super(message);
    this.name = 'PasskeyApiError';
  }
}

/**
 * ReauthCancelledError: thrown when the user closes the confirm it's you dialog without reauthenticating
 */
export class ReauthCancelledError extends Error {
  constructor() {
    super('Reauthentication cancelled');
    this.name = 'ReauthCancelledError';
  }
}

/**
 * Lets an app replace the built-in reauth dialog with its own UI.
 * The handler resolves true once the user has confirmed, false if they cancel.
 */
export type ReauthHandler = (client: PasskeyClient, methods: ReauthMethod[]) => Promise<boolean>;
let reauthHandler: ReauthHandler | null = null;

/** Override how REAUTH_REQUIRED is resolved (default: <passkey-reauth-dialog>). */
export function setReauthHandler(h: ReauthHandler) {
  reauthHandler = h;
}

/**
 * base: where the router is mounted (default /passkeys); a trailing slash is removed before joining paths
 * credentials: 'same-origin' sends the site's session cookie
 * Every request carries the CSRF header ther server requires
 */
export class PasskeyClient {
  constructor(public readonly base: string = DEFAULT_API_BASE) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(this.base.replace(/\/$/, '') + path, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-PasskeyUX': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    /**
     * Reads the body as text first so an empty response doesn't crash JSON.parse
     * Non-2xx responses become a PasskeyApiError with the server's code and message
     */
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const e = (data as ErrorBody).error ?? { code: 'INTERNAL', message: res.statusText };
      throw new PasskeyApiError(res.status, e.code, e.message, e.reauthMethods ?? []);
    }
    return data as T;
  }

  /** Fetches the users's passkeys for the management UI */
  list(): Promise<PasskeyListResponse> {
    return this.call('GET', '/credentials');
  }

  /** 
   * The full registration roundtrip
   * get options
   * show the browser's "create passkey" UI
   * send the result back with the ceremony id
   * return the new passkey's summary
   */
  async register(opts: { name?: string; hint?: 'security-key' | 'client-device' | 'hybrid' } = {}): Promise<PasskeySummary> {
    const { ceremonyId, options } = await this.call<OptionsEnvelope<CreationOptionsJSON>>('POST', '/register/options', { hint: opts.hint });
    const cred = await runCeremony(false, (signal) =>
      navigator.credentials.create({ publicKey: toCreationOptions(options), signal }),
    );
    const { passkey } = await this.call<{ passkey: PasskeySummary }>('POST', '/register/verify', {
      ceremonyId,
      credential: registrationToJSON(cred as PublicKeyCredential),
      name: opts.name,
    });
    return passkey;
  }

  /**
   * Sign-in round trip
   * With conditional: true, mediation: 'conditional' means no prompt appears instead the browser 
   * waits and offers passkeys in the username field's autofill menu (F18), Without it a normal modal prompt opens (F17)
   * On success the server has created the session; the caller then redirects
   */
  async signIn(opts: { conditional?: boolean } = {}): Promise<void> {
    const conditional = !!opts.conditional;
    const { ceremonyId, options } = await this.call<OptionsEnvelope<RequestOptionsJSON>>('POST', '/signin/options', {});
    const cred = await runCeremony(conditional, (signal) =>
      navigator.credentials.get({
        publicKey: toRequestOptions(options),
        signal,
        ...(conditional ? { mediation: 'conditional' as CredentialMediationRequirement } : {}),
      }),
    );
    await this.call('POST', '/signin/verify', { ceremonyId, credential: authenticationToJSON(cred as PublicKeyCredential) });
  }

  /**
   * Reauth round trip: 
   * the server has asked for a fresh authentication, 
   * so we get options, show the browser's "sign in" UI
   * and send the result back with the ceremony id
   */
  async reauthWithPasskey(): Promise<void> {
    const { ceremonyId, options } = await this.call<OptionsEnvelope<RequestOptionsJSON>>('POST', '/reauth/options', {});
    const cred = await runCeremony(false, (signal) => navigator.credentials.get({ publicKey: toRequestOptions(options), signal }));
    await this.call('POST', '/reauth/verify', { ceremonyId, credential: authenticationToJSON(cred as PublicKeyCredential) });
  }

  /** Reauth with a password */
  async reauthWithPassword(password: string): Promise<void> {
    await this.call('POST', '/reauth/password', { password });
  }

  /** 
   * Removes a passkey. 
   * encodeURIComponent keeps the id safe inside the URL
   */
  async remove(id: string): Promise<{ wasLast: boolean }> {
    return this.call('DELETE', `/credentials/${encodeURIComponent(id)}`);
  }

  /**
   * Wraps a sensitive action (create or delete)
   * If the server answers REAUTH_REQUIRED, it opens the reauth UI with the methods the server allowed
   * If the user confirms, retires the action once. Any other error is rethrown unchanged
   */
  async withReauth<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof PasskeyApiError) || err.code !== 'REAUTH_REQUIRED') throw err;
      const handler = reauthHandler ?? openReauthDialog;
      const ok = await handler(this, err.reauthMethods);
      if (!ok) throw new ReauthCancelledError();
      return fn();
    }
  }
}

/**
 * One shared client per API base, so all ocmponents on a page
 * pointing at the same server share one instance
 */
const clients = new Map<string, PasskeyClient>();
export function getClient(base: string = DEFAULT_API_BASE): PasskeyClient {
  let c = clients.get(base);
  if (!c) clients.set(base, (c = new PasskeyClient(base)));
  return c;
}
