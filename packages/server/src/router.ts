/**
 * This file is the HTTP layer: it turns the app's option into ten endpoints, enforces
 * the reauthentication, ownership and last-passkey policies, and calls the verifier.
 * It is written against Node's IncomingMessage/ServerResponse, which Express's request 
 * and response extend, so the same function works as Express middleware or a plain Node handler
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import {
  defaultPasskeyName,
  toBase64Url,
  type AuthenticationResponseJSON,
  type CreationOptionsJSON,
  type ErrorBody,
  type ErrorCode,
  type FactorId,
  type PasskeyListResponse,
  type PasskeySummary,
  type ReauthMethod,
  type RegistrationResponseJSON,
  type RequestOptionsJSON,
} from '@passkeyux/core';
import { SUPPORTED_ALGS } from './cose.js';
import {
  MemoryCeremonyStore,
  MemoryPasskeyStore,
  randomId,
  type CeremonyStore,
  type PasskeyRecord,
  type PasskeyStore,
} from './stores.js';
import { builtinVerifier, VerificationError, type Verifier } from './verify.js';

/** Awaitable<T>: a value or promise of it, so the app's callbacks can be sync or async */
type Awaitable<T> = T | Promise<T>;
/** Req: a Node request that may also carry body (set by express.json()) and originalUrl (set by Express) */
type Req = IncomingMessage & { body?: unknown; originalUrl?: string };
type Res = ServerResponse;
/** Next: Express's "pass to the next handler" callback */
type Next = (err?: unknown) => void;

/**
 * PasskeyUser: what getUser returns
 * id: is the internal account id (never given to authenticators)
 * name: is shown in the passkey picker
 */
export interface PasskeyUser {
  id: string;
  name: string;
  displayName?: string;
}

/**
 * SessionAdapter: how the router reads and writes:
 * "when did this session last strongly authenticate"
 * the basis of F13/F26
 */
export interface SessionAdapter {
  getLastAuthAt(req: Req): Awaitable<number | undefined | null>;
  setLastAuthAt(req: Req, epochMs: number): Awaitable<void>;
}

/**
 * The event sent to onEvent
 * Each has a distinct type so a switch on it gets the right fields
 * Apps use these for security emails (F14/F27) and audit logsw
 */
export type PasskeyEvent =
  | { type: 'passkey.created'; userId: string; passkey: PasskeySummary }
  | { type: 'passkey.deleted'; userId: string; passkey: PasskeySummary; wasLast: boolean }
  | { type: 'passkey.signin'; userId: string; passkeyId: string }
  | { type: 'reauth.succeeded'; userId: string; method: ReauthMethod }
  | { type: 'reauth.failed'; userId: string; method: ReauthMethod };

export interface PasskeyRouterOptions {
  /**
   * Required: the site's identity (rpId, rpName, origins)
   * Functions: getUser, onSignIn and session
   * These connect the router to the app's own login system
   */
  rpId: string;
  rpName: string;
  origins: string | string[];
  getUser(req: Req): Awaitable<PasskeyUser | null>;
  onSignIn(req: Req, res: Res, userId: string): Awaitable<void>;
  session: SessionAdapter;

  /**
   * store, ceremonies, verifier: swappable parts;
   * They default to the in-memory stores and built-in verifier
   */
  store?: PasskeyStore;
  ceremonies?: CeremonyStore;
  verifier?: Verifier;

  /** F28: can the account sign in without passkeys (password, social, ...)? 
   * Default: false (blocks removing the last passkey). 
   * */
  hasOtherSignInMethod?(userId: string): Awaitable<boolean>;
  /** Enables password reauthentication (needed before a user's first passkey can be added). */
  verifyPassword?(req: Req, userId: string, password: string): Awaitable<boolean>;

  /** 
   * F13 & F26 policy. 
   * Window length (default 300 s), whether it applies to adding and deleting
   * The password-attempt limit (default 5 per 15 min)
   * */
  reauth?: {
    /** Window after a strong authentication during which sensitive actions are allowed. Default 300 s. */
    maxAgeSeconds?: number;
    requireForRegistration?: boolean; // default true (F13)
    requireForDeletion?: boolean; // default true (F26)
    /** Failed password reauth attempts allowed per user per window. Default 5 / 15 min. */
    maxPasswordAttempts?: number;
    passwordAttemptWindowSeconds?: number;
  };

  // Required by default so every passkey use needs a biometric or PIN
  userVerification?: 'required' | 'preferred';
  // How long ceremonies stay valid (default is 5 mins)
  timeoutMs?: number;
  // Extra authenticator names
  aaguidNames?: Record<string, string>;
  /** Optional mount prefix to strip when not mounted through Express (e.g. "/passkeys"). */
  basePath?: string;
  /** Hook for notifications (F14/F27) and audit logging. Errors are swallowed. */
  onEvent?(event: PasskeyEvent): Awaitable<void>;
  /** Override the clock (tests). */
  now?(): number;
}

/**
 * HttpError: thrown by handlers to send a specific HTTP status, error code and user facing message
 * extra: carries additional fields such as reauthMethods
 */
export class HttpError extends Error {
  constructor(public status: number, public code: ErrorCode, message: string, public extra: Partial<ErrorBody['error']> = {}) {
    super(message);
  }
}

/** CSRF_HEADER: the header every non-GET request must carry */
export const CSRF_HEADER = 'x-passkeyux';

/**
 * The returned object is a callable middleware function with three extras:
 * markAuthenticated: call after your own logins
 * factors: the server side factor manifest
 * store: for tests and admin tooling
 */
export interface PasskeyRouter {
  (req: Req, res: Res, next?: Next): Promise<void>;
  markAuthenticated(req: Req): Promise<void>;
  factors(): Record<FactorId, boolean>;
  readonly store: PasskeyStore;
}


export function createPasskeyRouter(opts: PasskeyRouterOptions): PasskeyRouter {
  /** Declaration of the secure defaults */
  const now = opts.now ?? Date.now;
  const store = opts.store ?? new MemoryPasskeyStore();
  const ceremonies = opts.ceremonies ?? new MemoryCeremonyStore(10_000, now);
  const verifier = opts.verifier ?? builtinVerifier;
  const origins = Array.isArray(opts.origins) ? opts.origins : [opts.origins];
  const uv = opts.userVerification ?? 'required';
  const timeout = opts.timeoutMs ?? 300_000;
  const reauthMaxAgeMs = (opts.reauth?.maxAgeSeconds ?? 300) * 1000;
  const reauthOnRegister = opts.reauth?.requireForRegistration ?? true;
  const reauthOnDelete = opts.reauth?.requireForDeletion ?? true;
  const maxPwAttempts = opts.reauth?.maxPasswordAttempts ?? 5;
  const pwWindowMs = (opts.reauth?.passwordAttemptWindowSeconds ?? 900) * 1000;
  const pwAttempts = new Map<string, number[]>();

  /**
   * Fails at startup on misconfiguration rather than at the first sign-in.
   * Each origin's host must equal the RP ID or be a subdomain of it, a rule browsers enforce
   * The leading dot in .${rpId} prevents evilexample.com from matching example.com
   */
  if (!opts.rpId || !opts.rpName) throw new Error('rpId and rpName are required');
  if (origins.length === 0) throw new Error('at least one origin is required');
  for (const o of origins) {
    const host = new URL(o).hostname;
    if (host !== opts.rpId && !host.endsWith(`.${opts.rpId}`)) throw new Error(`origin ${o} is not within rpId ${opts.rpId}`);
  }

  /**
   * Converts a stored record into the browser-safe summary by copying only the display
   * Public key counter, user handle and AAGUID never leave the server 
   */
  const summary = (r: PasskeyRecord): PasskeySummary => ({
    id: r.id,
    name: r.name,
    createdAt: r.createdAt,
    lastUsedAt: r.lastUsedAt,
    backedUp: r.backedUp,
    backupEligible: r.backupEligible,
    transports: r.transports,
    authenticatorAttachment: r.authenticatorAttachment,
  });

  /**
   * Calls the app's evernt hook if there's one
   * Errors are swallowed on purpose
   */
  const emit = async (e: PasskeyEvent) => {
    try {
      await opts.onEvent?.(e);
    } catch {
      /* notification failures must not break auth flows */
    }
  };

  /**
   * Works out how the usr can confirm their identity with a passkey if they have one
   * and with a password if the app enabled it
   */
  const reauthMethods = async (userId: string): Promise<ReauthMethod[]> => {
    const m: ReauthMethod[] = [];
    if ((await store.listByUser(userId)).length > 0) m.push('passkey');
    if (opts.verifyPassword) m.push('password');
    return m;
  };

  /** Gets the signed in user or stops with 401 */
  const requireUser = async (req: Req) => {
    const user = await opts.getUser(req);
    if (!user) throw new HttpError(401, 'NOT_SIGNED_IN', 'Sign in first.');
    return user;
  };

  /**
   * Passes only if the session has a recorded strong authentication no older than the window
   * and not in the future. (A future timestamp would mean tampering or a clock bug)
   */
  const requireFreshAuth = async (req: Req, userId: string) => {
    const last = await opts.session.getLastAuthAt(req);
    if (typeof last === 'number' && now() - last <= reauthMaxAgeMs && last <= now()) return;
    throw new HttpError(401, 'REAUTH_REQUIRED', 'Confirm it’s you to continue.', {
      reauthMethods: await reauthMethods(userId),
    });
  };

  /**
   * Starts a ceremony: a random id the browser will echo back, a random 32-byte challenge, 
   * stored with its kind and for register or reauth
   */
  const newCeremony = async (kind: 'register' | 'signin' | 'reauth', extra: { userId?: string; userHandle?: string } = {}) => {
    const ceremonyId = randomId(24);
    const challenge = randomId(32);
    await ceremonies.put(ceremonyId, { kind, challenge, expiresAt: now() + timeout, ...extra });
    return { ceremonyId, challenge };
  };

  /**
   * Retrieves and consumes the ceremony. Missing, expired or reused ids fail with CEREMONY_EXPIRED
   * Checking kind stops a sign-in challenge from being used to complete a reauth and vice versa
   */
  const takeCeremony = async (id: unknown, kind: 'register' | 'signin' | 'reauth') => {
    if (typeof id !== 'string') throw new HttpError(400, 'BAD_REQUEST', 'ceremonyId missing');
    const c = await ceremonies.take(id);
    if (!c || c.kind !== kind) throw new HttpError(400, 'CEREMONY_EXPIRED', 'This request expired. Try again.');
    return c;
  };

  /**
   * Runs a verifier call and maps any VerificationError to a generic 400
   * The precise reason ("origin not allowed" and so on) stays on the server, so an attacker learns nothing from it
   * Other erros pass through as real server errors
   */
  const verifyOrThrow = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof VerificationError) throw new HttpError(400, 'VERIFICATION_FAILED', 'We couldn’t verify that passkey.', {});
      throw e;
    }
  };


  /**
   * Reuses the user handle from the user's existing passkeys so all of them refer to the same account on the authenticator
   * Stores the user and handle in the ceremony, so the verify step can't be completed by a different account
   */
  async function registerOptions(req: Req, body: Record<string, unknown>) {
    const user = await requireUser(req);
    if (reauthOnRegister) await requireFreshAuth(req, user.id);
    const existing = await store.listByUser(user.id);
    const userHandle = existing[0]?.userHandle ?? toBase64Url(randomBytes(32));
    const { ceremonyId, challenge } = await newCeremony('register', { userId: user.id, userHandle });
    const hint = body.hint;
    const options: CreationOptionsJSON = {
      rp: { id: opts.rpId, name: opts.rpName },
      user: { id: userHandle, name: user.name, displayName: user.displayName ?? user.name },
      challenge,
      pubKeyCredParams: SUPPORTED_ALGS.map((alg) => ({ type: 'public-key', alg })),
      timeout,
      /** Lists passkeys the user already has so an authenticator that alredy holds one refuses to make a duplicate */
      excludeCredentials: existing.map((r) => ({ type: 'public-key', id: r.id, transports: r.transports })),
      /** F09/F10: no authenticatorAttachment restriction, so platform, hybrid and security keys all work. */
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: uv },
      /** No make/model proof requested which is better for privacy and what consumer sites normally use */
      attestation: 'none',
      /** added only when the client asked for a known hint */
      ...(hint === 'security-key' || hint === 'client-device' || hint === 'hybrid' ? { hints: [hint] } : {}),
      /** Asks the browser to report whether the credential was made discoverable */
      extensions: { credProps: true },
    };
    return { ceremonyId, options };
  }

  /**
   * The same user who requested the options must be finishing the ceremony
   * Hands the browser's response to the verifier with everything it must match
   */
  async function registerVerify(req: Req, body: Record<string, unknown>) {
    const user = await requireUser(req);
    const c = await takeCeremony(body.ceremonyId, 'register');
    if (c.userId !== user.id) throw new HttpError(400, 'CEREMONY_EXPIRED', 'This request expired. Try again.');
    const credential = body.credential as RegistrationResponseJSON;
    const v = await verifyOrThrow(() =>
      verifier.verifyRegistration({
        response: credential,
        expectedChallenge: c.challenge,
        expectedOrigins: origins,
        expectedRpId: opts.rpId,
        requireUserVerification: uv === 'required',
      }),
    );
    /** Rejects a credential id that already exists */
    if (await store.get(v.credentialId)) throw new HttpError(409, 'ALREADY_REGISTERED', 'This passkey is already registered.');
    /** An optional custom name is trimmed and capped at 64 characters */
    const requested = typeof body.name === 'string' ? body.name.trim().slice(0, 64) : '';
    const attachment = credential.authenticatorAttachment;
    /**
     * Builds the record from verified values only (except the name and attachment, which are validated)
     * The name defaults to the AAGUID lookup
     * Saves, emits passkey.created and returns the browser safe summary
     */
    const record: PasskeyRecord = {
      id: v.credentialId,
      userId: user.id,
      userHandle: c.userHandle!,
      publicKey: v.publicKey,
      alg: v.alg,
      signCount: v.signCount,
      transports: v.transports,
      aaguid: v.aaguid,
      name: requested || defaultPasskeyName(v.aaguid, v.transports, opts.aaguidNames),
      backupEligible: v.backupEligible,
      backedUp: v.backedUp,
      authenticatorAttachment: attachment === 'platform' || attachment === 'cross-platform' ? attachment : null,
      createdAt: new Date(now()).toISOString(),
      lastUsedAt: null,
    };
    await store.create(record);
    const passkey = summary(record);
    await emit({ type: 'passkey.created', userId: user.id, passkey });
    return { passkey };
  }

  /**
   * No user needed, the paaskey identifies the account
   * allowCredentials: lets any of the site's passkeys answer including on a phone
   */
  async function signinOptions() {
    const { ceremonyId, challenge } = await newCeremony('signin');
    const options: RequestOptionsJSON = { challenge, rpId: opts.rpId, timeout, userVerification: uv, allowCredentials: [] };
    return { ceremonyId, options };
  }

  /**
   * Shared by sign in and passkey reauth
   * Looks up the stored passkey by the id the browser sent
   * An unlown id gets a message explaining it may have been deleted
   */
  async function assertion(c: { challenge: string }, credential: AuthenticationResponseJSON) {
    if (!credential || typeof credential.id !== 'string') throw new HttpError(400, 'BAD_REQUEST', 'credential missing');
    const record = await store.get(credential.id);
    if (!record) throw new HttpError(400, 'VERIFICATION_FAILED', 'This passkey isn’t registered with this account. It may have been removed.');
    const v = await verifyOrThrow(() =>
      verifier.verifyAuthentication({
        response: credential,
        expectedChallenge: c.challenge,
        expectedOrigins: origins,
        expectedRpId: opts.rpId,
        requireUserVerification: uv === 'required',
        credential: record,
      }),
    );
    await store.update(record.id, { signCount: v.newSignCount, backedUp: v.backedUp, lastUsedAt: new Date(now()).toISOString() });
    return record;
  }

  /**
   * Verifies the signature, then saves the new counter, current backup state and last used time
   * After verifying, the app's onSingIn creates the session for the passkey owner
   * Then the reauth window starts and an event is emitted
   */
  async function signinVerify(req: Req, res: Res, body: Record<string, unknown>) {
    const c = await takeCeremony(body.ceremonyId, 'signin');
    const record = await assertion(c, body.credential as AuthenticationResponseJSON);
    await opts.onSignIn(req, res, record.userId);
    await opts.session.setLastAuthAt(req, now());
    await emit({ type: 'passkey.signin', userId: record.userId, passkeyId: record.id });
    return { ok: true };
  }

  /** 
   * Unlike sign-in, allowCredentials lists only this user's passkeys 
   * User verification is always required here regardless of hte global setting 
   */
  async function reauthOptions(req: Req) {
    const user = await requireUser(req);
    const mine = await store.listByUser(user.id);
    if (mine.length === 0) throw new HttpError(400, 'BAD_REQUEST', 'No passkeys to confirm with.');
    const { ceremonyId, challenge } = await newCeremony('reauth', { userId: user.id });
    const options: RequestOptionsJSON = {
      challenge,
      rpId: opts.rpId,
      timeout,
      userVerification: 'required',
      allowCredentials: mine.map((r) => ({ type: 'public-key', id: r.id, transports: r.transports })),
    };
    return { ceremonyId, options };
  }

  /**
   * Verifies like sign-in but insists the passkey belongs to the signed-in user
   * Success restarts the auth window
   */
  async function reauthVerify(req: Req, body: Record<string, unknown>) {
    const user = await requireUser(req);
    const c = await takeCeremony(body.ceremonyId, 'reauth');
    if (c.userId !== user.id) throw new HttpError(400, 'CEREMONY_EXPIRED', 'This request expired. Try again.');
    let record: PasskeyRecord;
    try {
      record = await assertion(c, body.credential as AuthenticationResponseJSON);
    } catch (e) {
      await emit({ type: 'reauth.failed', userId: user.id, method: 'passkey' });
      throw e;
    }
    if (record.userId !== user.id) throw new HttpError(400, 'VERIFICATION_FAILED', 'Use a passkey for this account.');
    await opts.session.setLastAuthAt(req, now());
    await emit({ type: 'reauth.succeeded', userId: user.id, method: 'passkey' });
    return { ok: true };
  }

  /**
   * Only available if the app supplied verifyPassword
   * Keeps only failed attempts inside the window; at the limit refuses with 429 before checking the passoword so guessing is throttled
   */
  async function reauthPassword(req: Req, body: Record<string, unknown>) {
    const user = await requireUser(req);
    if (!opts.verifyPassword) throw new HttpError(400, 'BAD_REQUEST', 'Password confirmation is not enabled.');
    const t = now();
    const recent = (pwAttempts.get(user.id) ?? []).filter((x) => t - x < pwWindowMs);
    if (recent.length >= maxPwAttempts) throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Try again later.');
    const pw = typeof body.password === 'string' ? body.password : '';
    if (!pw || !(await opts.verifyPassword(req, user.id, pw))) {
      recent.push(t);
      pwAttempts.set(user.id, recent);
      await emit({ type: 'reauth.failed', userId: user.id, method: 'password' });
      throw new HttpError(400, 'VERIFICATION_FAILED', 'That password isn’t right.');
    }
    pwAttempts.delete(user.id);
    await opts.session.setLastAuthAt(req, t);
    await emit({ type: 'reauth.succeeded', userId: user.id, method: 'password' });
    return { ok: true };
  }

  /** 
   * List for the management UI. 
   * Returns the user's passkeys oldest first (ISO timestamps sort correctly as string)
   */
  async function list(req: Req): Promise<PasskeyListResponse> {
    const user = await requireUser(req);
    const records = await store.listByUser(user.id);
    records.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return {
      passkeys: records.map(summary),
      hasOtherSignInMethod: (await opts.hasOtherSignInMethod?.(user.id)) ?? false,
      reauthMethods: await reauthMethods(user.id),
    };
  }

  /**
   * Passkey deletion function
   * Reauthenticate before removing passkey
   * Last passkey guard enforced so the last passkey can't be deleted
   */
  async function remove(req: Req, id: string) {
    const user = await requireUser(req);
    const record = await store.get(id);
    if (!record || record.userId !== user.id) throw new HttpError(404, 'NOT_FOUND', 'Passkey not found.');
    if (reauthOnDelete) await requireFreshAuth(req, user.id);
    const mine = await store.listByUser(user.id);
    const wasLast = mine.length === 1;
    if (wasLast && !((await opts.hasOtherSignInMethod?.(user.id)) ?? false)) {
      throw new HttpError(409, 'LAST_PASSKEY', 'Add another way to sign in before removing your only passkey.');
    }
    await store.delete(id);
    const passkey = summary(record);
    await emit({ type: 'passkey.deleted', userId: user.id, passkey, wasLast });
    return { ok: true, wasLast };
  }

  /**
   * The server's self report audits
   */
  function factors(): Record<FactorId, boolean> {
    const f = {} as Record<FactorId, boolean>;
    f.F08 = true;
    f.F09 = true; // no attachment restriction
    f.F10 = true;
    f.F12 = true;
    f.F13 = reauthOnRegister;
    f.F17 = true;
    f.F18 = true;
    f.F20 = true;
    f.F21 = true;
    f.F23 = true;
    f.F24 = true;
    f.F26 = reauthOnDelete;
    f.F28 = true;
    return f;
  }

  /**
   * A lookup table from METHOD + path to the handler function
   * All option and verify calls are POST because they carry bodies and change state
   */
  const routes: Record<string, (req: Req, res: Res, body: Record<string, unknown>, param?: string) => Promise<unknown>> = {
    'POST /register/options': (req, _res, body) => registerOptions(req, body),
    'POST /register/verify': (req, _res, body) => registerVerify(req, body),
    'POST /signin/options': () => signinOptions(),
    'POST /signin/verify': (req, res, body) => signinVerify(req, res, body),
    'POST /reauth/options': (req) => reauthOptions(req),
    'POST /reauth/verify': (req, _res, body) => reauthVerify(req, body),
    'POST /reauth/password': (req, _res, body) => reauthPassword(req, body),
    'GET /credentials': (req) => list(req),
    'DELETE /credentials/:id': (req, _res, _body, id) => remove(req, id!),
    'GET /factors': async () => ({ factors: factors() }),
  };

  /**
   * Takes the path without they query string
   * Under Express's app.use('/passkeys',...) the rpefix is already stripped with basePath the router strips itself and passes requests outside its prefix along
   */
  const handler = async (req: Req, res: Res, next?: Next) => {
    let path = (req.url ?? '/').split('?')[0] ?? '/';
    if (opts.basePath && (path === opts.basePath || path.startsWith(opts.basePath + '/'))) path = path.slice(opts.basePath.length) || '/';
    else if (opts.basePath) return next ? next() : notFound(res);
    /** 
     * Builds the lookup key 
     * Unkown routes go to next()
     */
    const method = (req.method ?? 'GET').toUpperCase();
    let key = `${method} ${path}`;
    let param: string | undefined;
    const m = /^\/credentials\/([A-Za-z0-9_-]{1,1400})$/.exec(path);
    if (m) {
      key = `${method} /credentials/:id`;
      param = m[1];
    }
    const route = routes[key];
    if (!route) return next ? next() : notFound(res);

    /**
     * CSRF protection: a cross-site form or image can't add custom headers
     * and a cross-site fetch that does triggers a CORS preflight the site won't approve
     * -------------
     * Requireing x-passkeyux: 1 on all non-GET requests is a simple and effective CSRF defense
     * for blocking forged requests from other sites. It is not a secret, just a flag that the request came from the site itself.
     * -------------
     * Parses the JSON body for POSTs, runs the handler and sends its result
     * as 200 JSON unless the handler already responded
     * -------------
     * Expected errors become their JSON error body
     * Unexpected ones go to Express's error hanlder or a generic 500 that reveals nothing
     */
    try {
      if (method !== 'GET' && req.headers[CSRF_HEADER] !== '1') {
        throw new HttpError(403, 'BAD_REQUEST', `Missing ${CSRF_HEADER} header.`);
      }
      const body = method === 'POST' ? await readJson(req) : {};
      const result = await route(req, res, body, param);
      if (!res.headersSent) send(res, 200, result);
    } catch (err) {
      if (err instanceof HttpError) {
        send(res, err.status, { error: { code: err.code, message: err.message, ...err.extra } } satisfies ErrorBody);
      } else if (next) {
        next(err);
      } else {
        send(res, 500, { error: { code: 'INTERNAL', message: 'Something went wrong.' } } satisfies ErrorBody);
      }
    }
  };

  /**
   * Attaches the extra methods to the handler function and returns it
   * defineProperty makes store read-only
   */
  const router = handler as PasskeyRouter;
  router.markAuthenticated = async (req) => {
    await opts.session.setLastAuthAt(req, now());
  };
  router.factors = factors;
  Object.defineProperty(router, 'store', { value: store });
  return router;
}

/**
 * Writes a JSON response
 * no-store stops browsers and proxies from caching challenges or passkey lists 
 */
function send(res: Res, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}
function notFound(res: Res) {
  send(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
}

const MAX_BODY = 64 * 1024;

/**
 * If express.json() already parsed the body, use it
 * If another middleware left it as a string, use that
 * Otherwise read that raw stream, refusing anything over 64 kB and parse it as JSON
 */
async function readJson(req: Req): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !(req.body instanceof Uint8Array)) return req.body as Record<string, unknown>;
  let raw: string;
  if (typeof req.body === 'string') raw = req.body;
  else {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_BODY) throw new HttpError(413, 'BAD_REQUEST', 'Request body too large');
      chunks.push(chunk as Buffer);
    }
    raw = Buffer.concat(chunks).toString('utf8');
  }
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'BAD_REQUEST', 'Body must be a JSON object');
  }
}
