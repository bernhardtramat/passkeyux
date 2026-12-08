# Adding Passkeys to Your Website with PasskeyUX

_Last updated: 2026-11-16_

## Before you start

Adding passkeys takes eight steps: install one package, give the library a database table, mount one router, and drop components into two pages. Your existing password login keeps working throughout; passkeys are added next to it.

### What you will build

| Page | What users get | Factors |
| --- | --- | --- |
| Sign-in page | "Sign in with a passkey" button, passkey suggestions in the username field's autofill, your password form below as the fallback | F02, F17, F18, F19 |
| Account settings | A promotion card, a "Passkeys" section to create and delete passkeys, a step-up "Confirm it's you" prompt, and protection against deleting the last passkey | F01, F02, F08, F13, F23, F24, F26, F28 |
| Server | Ten endpoints under `/passkeys`, signature verification, reauth window, last-passkey guard, CSRF protection | F09, F10, F12, F20, F21 by default |

Factor numbers refer to the 28-factor framework in *Passkeys in the Wild* (SOUPS 2026).

### Requirements

- **Node.js 20 or newer** (22+ if you use the optional SimpleWebAuthn verifier).
- **A Node web server.** The router is Express-compatible middleware; it also works with plain `node:http`. Other frameworks (Fastify, Next.js) need a thin adapter that passes Node's raw request and response; that path is untested.
- **Server-side sessions** (for example `express-session`). The library reads and writes one timestamp in the session.
- **HTTPS in production.** Browsers only allow WebAuthn on secure origins; `http://localhost` is the one exception for development.
- **A database** for passkeys (any SQL or document store).

### Choose your RP ID first

The RP ID (relying party ID) is the domain your passkeys belong to. Every passkey is permanently bound to it, so changing it later makes every existing passkey stop working.

- Use your **registrable domain**, e.g. `example.com`, not `www.example.com`. Passkeys then work on `example.com`, `www.example.com` and `app.example.com`.
- List every origin that will show passkey UI, e.g. `https://example.com` and `https://app.example.com`. The router refuses to start if an origin is outside the RP ID.
- For local development use `localhost` and `http://localhost:<port>`.

> The library is an early release (v0.2, MVP). It covers 11 of the 28 factors directly plus 5 through defaults. Notifications, renaming passkeys, mobile-app sharing and security-key-specific UI are on the roadmap (see the Reference section).

## Step 1: Install the packages

Everything is in one npm package:

```bash
npm install passkeyux
```

Your backend imports `passkeyux/server`; the browser loads `passkeyux/elements`. React and Vue apps use `passkeyux/react` or `passkeyux/vue` instead of the raw elements, with nothing extra to install.

Optional: to verify passkeys with SimpleWebAuthn instead of the built-in verifier (Step 7), also install `@simplewebauthn/server`:

```bash
npm install @simplewebauthn/server
```

| Import | Runs in | What it gives you |
| --- | --- | --- |
| `passkeyux/server` | Your Node backend | `createPasskeyRouter`, stores, session adapter, verifier |
| `passkeyux/elements` | The browser | Seven Web Components in one ES module (about 40 KB unminified) |
| `passkeyux/react` | The browser (React 18+) | The components as React components, plus `usePasskeys` and `usePasskeySupport` hooks |
| `passkeyux/vue` | The browser (Vue 3.3+) | The components as Vue components, a plugin, and `usePasskeys` and `usePasskeySupport` composables |
| `passkeyux/simplewebauthn` | Your backend (optional) | Swaps the built-in verifier for SimpleWebAuthn; see Step 7 |
| `passkeyux` | Both | Factor list, shared types, base64url helpers |

Each import path loads only its own code, so your server never loads browser code and your bundler leaves out the parts you don't import. React, Vue and SimpleWebAuthn are optional peer dependencies: npm doesn't install them for you, so use the ones your app already has. The server and elements have no third-party runtime dependencies.

## Step 2: Store passkeys in your database

The library ships with in-memory stores that lose everything on restart, so create a `passkeys` table and implement the five-method `PasskeyStore` interface over it. None of the stored data is secret: a public key can verify signatures but never create them.

### Table

```sql
CREATE TABLE passkeys (
  id                       TEXT PRIMARY KEY,      -- credential id (base64url)
  user_id                  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_handle              TEXT NOT NULL,         -- random handle given to the authenticator
  public_key               TEXT NOT NULL,         -- COSE key, base64url
  alg                      INTEGER NOT NULL,      -- COSE algorithm, e.g. -7
  sign_count               INTEGER NOT NULL,
  transports               TEXT NOT NULL,         -- JSON array, e.g. ["internal","hybrid"]
  aaguid                   TEXT NOT NULL,
  name                     TEXT NOT NULL,         -- shown on the passkey card
  backup_eligible          BOOLEAN NOT NULL,
  backed_up                BOOLEAN NOT NULL,
  authenticator_attachment TEXT,                  -- 'platform' | 'cross-platform' | NULL
  created_at               TEXT NOT NULL,         -- ISO 8601
  last_used_at             TEXT
);
CREATE INDEX passkeys_user_id ON passkeys(user_id);
```

### PasskeyStore implementation

This example uses a generic `db.query(sql, params)` helper (PostgreSQL placeholders); adapt it to your driver or ORM.

```js
// passkey-store.js
const toRecord = (r) => r && ({
  id: r.id, userId: r.user_id, userHandle: r.user_handle, publicKey: r.public_key,
  alg: r.alg, signCount: r.sign_count, transports: JSON.parse(r.transports),
  aaguid: r.aaguid, name: r.name, backupEligible: r.backup_eligible, backedUp: r.backed_up,
  authenticatorAttachment: r.authenticator_attachment,
  createdAt: r.created_at, lastUsedAt: r.last_used_at,
});

const COLUMNS = {
  userHandle: 'user_handle', publicKey: 'public_key', alg: 'alg', signCount: 'sign_count',
  transports: 'transports', aaguid: 'aaguid', name: 'name', backupEligible: 'backup_eligible',
  backedUp: 'backed_up', authenticatorAttachment: 'authenticator_attachment',
  createdAt: 'created_at', lastUsedAt: 'last_used_at',
};

export class DbPasskeyStore {
  constructor(db) { this.db = db; }

  async listByUser(userId) {
    const { rows } = await this.db.query('SELECT * FROM passkeys WHERE user_id = $1', [userId]);
    return rows.map(toRecord);
  }

  async get(id) {
    const { rows } = await this.db.query('SELECT * FROM passkeys WHERE id = $1', [id]);
    return toRecord(rows[0]) ?? null;
  }

  async create(r) {
    await this.db.query(
      `INSERT INTO passkeys (id, user_id, user_handle, public_key, alg, sign_count, transports, aaguid, name,
         backup_eligible, backed_up, authenticator_attachment, created_at, last_used_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [r.id, r.userId, r.userHandle, r.publicKey, r.alg, r.signCount, JSON.stringify(r.transports), r.aaguid,
       r.name, r.backupEligible, r.backedUp, r.authenticatorAttachment, r.createdAt, r.lastUsedAt],
    );
  }

  async update(id, patch) {
    const keys = Object.keys(patch).filter((k) => k in COLUMNS);   // never id or userId
    if (!keys.length) return;
    const sets = keys.map((k, i) => `${COLUMNS[k]} = $${i + 2}`).join(', ');
    const vals = keys.map((k) => (k === 'transports' ? JSON.stringify(patch[k]) : patch[k]));
    await this.db.query(`UPDATE passkeys SET ${sets} WHERE id = $1`, [id, ...vals]);
  }

  async delete(id) {
    await this.db.query('DELETE FROM passkeys WHERE id = $1', [id]);
  }
}
```

- `update` only accepts known columns, so a patch can never move a passkey to another account.
- `create` must fail on a duplicate `id`; the primary key does that.

### Ceremony store (only if you run more than one server)

Each sign-in or registration issues a one-time challenge. The default in-memory store works for a single server process. Behind a load balancer, the options request and the verify request can hit different servers, so store challenges somewhere shared. `take` must read and delete in one step, so a challenge can never be used twice.

```js
// ceremony-store.js (Redis via node-redis v4; GETDEL needs Redis 6.2+)
export class RedisCeremonyStore {
  constructor(redis) { this.redis = redis; }

  async put(id, ceremony) {
    const ttlMs = Math.max(1, ceremony.expiresAt - Date.now());
    await this.redis.set(`pkux:ceremony:${id}`, JSON.stringify(ceremony), { PX: ttlMs });
  }

  async take(id) {
    const raw = await this.redis.getDel(`pkux:ceremony:${id}`);
    return raw ? JSON.parse(raw) : null;
  }
}
```

Redis expires the key on its own, so no cleanup job is needed. A SQL table with `DELETE ... RETURNING` works the same way.

## Step 3: Mount the server router

Create one router, give it five callbacks into your existing user and session code, and mount it at `/passkeys`. Then add one line to your password login so users can add a passkey right after signing in.

### Express example

```js
// server.js
import express from 'express';
import session from 'express-session';
import { createPasskeyRouter, expressSessionAdapter } from 'passkeyux/server';
import { DbPasskeyStore } from './passkey-store.js';
import { db, findUserById, verifyUserPassword, userHasPassword, sendSecurityEmail } from './your-app.js';

const app = express();

// 1. Sessions and JSON bodies must come before the passkey router.
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: true, sameSite: 'lax' },
}));
app.use(express.json());

// 2. The passkey router.
const passkeys = createPasskeyRouter({
  rpId: 'example.com',
  rpName: 'Example',
  origins: ['https://example.com', 'https://www.example.com'],

  store: new DbPasskeyStore(db),
  session: expressSessionAdapter(),

  // Who is signed in? Return { id, name } or null.
  getUser: async (req) => {
    const u = req.session.userId && (await findUserById(req.session.userId));
    return u ? { id: u.id, name: u.email, displayName: u.fullName } : null;
  },

  // A passkey sign-in succeeded: start the session (new id to prevent session fixation).
  onSignIn: (req, _res, userId) =>
    new Promise((resolve, reject) =>
      req.session.regenerate((err) => {
        if (err) return reject(err);
        req.session.userId = userId;
        resolve();
      }),
    ),

  // F28: can this account still sign in without passkeys?
  hasOtherSignInMethod: (userId) => userHasPassword(userId),

  // Lets users confirm their identity with a password (needed before their first passkey).
  verifyPassword: (_req, userId, password) => verifyUserPassword(userId, password),

  // F14 / F27: tell the user when passkeys are added or removed.
  onEvent: async (e) => {
    if (e.type === 'passkey.created' || e.type === 'passkey.deleted') await sendSecurityEmail(e.userId, e);
  },
});

app.use('/passkeys', passkeys);
```

### Start the reauth window in your password login

Adding or deleting a passkey requires a strong authentication in the last 5 minutes (F13/F26). Passkey sign-ins start that window automatically; your own login must start it too:

```js
app.post('/login', async (req, res) => {
  const user = await checkUsernameAndPassword(req.body.email, req.body.password);
  if (!user) return res.redirect('/login?error=invalid');
  req.session.regenerate(async () => {
    req.session.userId = user.id;
    await passkeys.markAuthenticated(req);   // <- add this line
    res.redirect('/account');
  });
});
```

Without it, users are asked to confirm their identity again immediately after logging in. Call `markAuthenticated` after any strong sign-in (password + 2FA, SSO return, email magic link).

### Serve the browser bundle

```js
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
app.get('/js/passkeys.js', (_req, res) => res.sendFile(require.resolve('passkeyux/elements')));
```

If your site uses a bundler (Vite, webpack, esbuild), skip this and `import 'passkeyux/elements'` in your frontend code instead.

### What each callback is for

| Option | Required | Purpose |
| --- | --- | --- |
| `rpId`, `rpName`, `origins` | Yes | Site identity (see Before you start) |
| `getUser(req)` | Yes | The signed-in account, or `null` |
| `onSignIn(req, res, userId)` | Yes | Create the session after a passkey sign-in |
| `session` | Yes | Where the reauth timestamp lives; `expressSessionAdapter()` for `req.session` |
| `store` | Production | Your `PasskeyStore` (Step 2); defaults to memory |
| `ceremonies` | Multi-server | Shared `CeremonyStore` (Step 2); defaults to memory |
| `hasOtherSignInMethod(userId)` | Recommended | Defaults to `false`, which blocks deleting a user's only passkey |
| `verifyPassword(req, userId, pw)` | Recommended | Without it, a user whose window has lapsed can only confirm with an existing passkey |
| `onEvent(event)` | Recommended | Security emails and audit logs |

Not using Express? Call the router as a plain Node handler and pass `basePath: '/passkeys'` so it strips the prefix itself (the demo app in `examples/demo/server.mjs` does this).

## Step 4: Add passkeys to your sign-in page

Wrap your existing login form in four components: the form keeps working exactly as before, and passkey sign-in appears above it and in its username field's autofill.

```html
<script type="module" src="/js/passkeys.js"></script>

<passkey-auth-methods>
  <!-- F17: dedicated passkey button. slot="passkeys" always renders it first (F02). -->
  <passkey-signin-button slot="passkeys" redirect="/account"></passkey-signin-button>

  <!-- F19: your existing form, under an "Other ways to sign in" heading -->
  <passkey-fallback>
    <form method="post" action="/login">
      <label for="email">Email</label>
      <!-- F18: wrap the identifier input to get passkey autofill -->
      <passkey-username-field redirect="/account">
        <input id="email" name="email" type="email" autocomplete="email" required>
      </passkey-username-field>

      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required>
      <button type="submit">Sign in</button>
    </form>
    <!-- social login buttons, magic-link option, etc. can go here too -->
  </passkey-fallback>
</passkey-auth-methods>
```

### What each piece does

| Component | Behaviour |
| --- | --- |
| `<passkey-auth-methods>` | Renders children marked `slot="passkeys"` before everything else, whatever their order in your markup. |
| `<passkey-signin-button>` | Shows "Sign in with a passkey"; opens the browser's passkey prompt; on success follows `redirect`. Hidden in browsers without passkey support. |
| `<passkey-username-field>` | Adds `webauthn` to the input's `autocomplete` (giving `email webauthn` here) and keeps a background request open, so the browser lists the user's passkeys in the field's autofill menu. Picking one signs in and follows `redirect`. The input stays an ordinary form field. |
| `<passkey-fallback>` | Puts your other methods under an "Other ways to sign in" divider. |

### Using React?

Use `passkeyux/react` instead of the raw elements: the same components as React components with callback props (`<PasskeySignInButton onSignIn={...} />`, `<PasskeyManager onDeleted={...} />`), plus `usePasskeys` and `usePasskeySupport` hooks. It is safe to import during server-side rendering. See [packages/react/README.md](../packages/react/README.md); the server steps in this guide are unchanged.

### Using Vue?

Use `passkeyux/vue`: the same components as Vue components with events (`<PasskeySignInButton @sign-in="..." />`, `<PasskeyManager @deleted="..." />`), a plugin (`app.use(PasskeyUX, { api: '/passkeys' })`) and `usePasskeys` / `usePasskeySupport` composables. It is SSR-safe (Nuxt, Vite SSR). See [packages/vue/README.md](../packages/vue/README.md); the server steps in this guide are unchanged.

### Things to know

- **One input only.** `<passkey-username-field>` uses the first `<input>` inside it. If you leave it empty it creates one named from its `name` attribute (default `username`).
- **Redirects stay on your site.** `redirect` is followed only if it resolves to the same origin, so it can't be abused as an open redirect. To handle sign-in yourself, omit `redirect` and listen for the event:

```js
document.addEventListener('passkey-signin', () => {
  const next = new URLSearchParams(location.search).get('next') ?? '/dashboard';
  location.assign(next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard');
});
```

- **Button and autofill cooperate.** Browsers allow one passkey request at a time; clicking the button cancels the background autofill request and restarts it if the user closes the prompt.
- **Errors from autofill** (for example, a password manager offering a passkey you deleted) don't show inline. Listen for `passkey-error` and display `event.detail.message` near the form:

```js
document.querySelector('passkey-username-field')
  .addEventListener('passkey-error', (e) => showFormError(e.detail.message));
```

- **Custom API path.** If you mounted the router somewhere other than `/passkeys`, add `api="/your/path"` to every component.

## Step 5: Add passkey management to account settings

Put a promotion card and the passkey manager on your account or security settings page. The manager handles creating, listing and deleting passkeys, including the "Confirm it's you" step and the last-passkey protection.

```html
<script type="module" src="/js/passkeys.js"></script>

<!-- F01: shown only to users with no passkey yet; "Not now" is remembered per browser -->
<passkey-promo dismissible></passkey-promo>

<!-- F02: passkeys render above your password settings -->
<passkey-auth-methods>
  <section>
    <h2>Password</h2>
    <!-- your existing change-password UI -->
  </section>
  <passkey-manager slot="passkeys"></passkey-manager>
</passkey-auth-methods>
```

### What users experience

1. **Create.** "Create a passkey" (in the promo or the manager) opens the browser's prompt. If they signed in more than 5 minutes ago, a "Confirm it's you" dialog appears first, offering their existing passkey or password; after confirming, creation continues automatically.
2. **Review.** Each passkey is a card: its name (detected from the authenticator, e.g. "iCloud Keychain" or "Google Password Manager"), a "Synced" or "This device only" tag, when it was created and when it was last used.
3. **Delete.** Delete opens a confirmation naming the passkey. If it's their last passkey and they have a password, they see a warning. If it's their last passkey and they have no other way to sign in, they get "You can't delete your only passkey" with a button to create another instead.
4. **Step-up.** Deleting outside the 5-minute window shows "Confirm it's you" before the delete goes through.

The server enforces the same rules (reauth, ownership, last-passkey guard), so they hold even if someone calls the API directly.

### Reacting to changes

The components emit events you can use to refresh other parts of the page:

```js
document.addEventListener('passkey-created', (e) => console.log('added', e.detail.passkey.name));
document.addEventListener('passkey-deleted', (e) => {
  if (e.detail.wasLast) showBanner('You no longer have a passkey. Sign in with your password next time.');
});
```

### If you build your own UI

Use the client directly instead of the components:

```js
import { getClient } from 'passkeyux/elements';
const client = getClient('/passkeys');

const { passkeys, hasOtherSignInMethod } = await client.list();
await client.withReauth(() => client.register());     // opens the reauth dialog if needed
await client.withReauth(() => client.remove(passkeys[0].id));
```

`setReauthHandler(async (client, methods) => boolean)` replaces the built-in "Confirm it's you" dialog with your own; resolve `true` once the user has confirmed via `client.reauthWithPasskey()` or `client.reauthWithPassword(pw)`.

## Step 6: Match your brand and send notifications

You can restyle the components with CSS variables and hook security notifications into server events. Wording, ordering and flows are fixed on purpose: consistent passkey UX across sites is the point of the library.

### Theming

Set these custom properties on `:root` or any ancestor of the components:

```css
:root {
  --pkux-accent: #6d28d9;        /* primary buttons, icons, focus ring */
  --pkux-accent-text: #ffffff;   /* text on primary buttons */
  --pkux-text: #111827;
  --pkux-muted: #6b7280;         /* secondary text */
  --pkux-surface: #ffffff;       /* card and dialog background */
  --pkux-border: #e5e7eb;
  --pkux-danger: #b91c1c;        /* delete buttons, warnings */
  --pkux-radius: 12px;
  --pkux-font: "Inter", system-ui, sans-serif;
  --pkux-gap: 1.5rem;            /* spacing inside <passkey-auth-methods> */
}

@media (prefers-color-scheme: dark) {
  :root { --pkux-text: #f3f4f6; --pkux-surface: #111827; --pkux-border: #374151; --pkux-muted: #9ca3af; }
}
```

The simplest approach is to point them at your existing design tokens, e.g. `--pkux-accent: var(--brand-primary);`, so the components follow your theme, including dark mode.

For finer control, components expose parts you can style from outside:

```css
passkey-manager::part(section) { box-shadow: none; }
passkey-promo::part(card) { border-style: dashed; }
passkey-signin-button::part(button) { text-transform: none; }
```

Available parts: `card`, `title`, `body`, `button`, `primary`, `danger`, `section`, `dialog`, `heading` (not every component has every part).

### Security notifications (F14, F27)

Email users whenever a passkey is added to or removed from their account. If an attacker ever gets into a session, this is how the real owner finds out. Use the `onEvent` option from Step 3:

```js
onEvent: async (e) => {
  switch (e.type) {
    case 'passkey.created':
      await mail(e.userId, 'A passkey was added to your account',
        `"${e.passkey.name}" was added on ${new Date().toUTCString()}. If this wasn't you, reset your password and remove it.`);
      break;
    case 'passkey.deleted':
      await mail(e.userId, 'A passkey was removed from your account', `"${e.passkey.name}" was removed.`);
      break;
    case 'reauth.failed':
      audit.log('reauth_failed', e);   // useful for spotting guessing attempts
      break;
  }
},
```

| Event | When | Fields |
| --- | --- | --- |
| `passkey.created` | A passkey was registered | `userId`, `passkey` |
| `passkey.deleted` | A passkey was removed | `userId`, `passkey`, `wasLast` |
| `passkey.signin` | A passkey sign-in succeeded | `userId`, `passkeyId` |
| `reauth.succeeded` | "Confirm it's you" succeeded | `userId`, `method` |
| `reauth.failed` | "Confirm it's you" failed | `userId`, `method` |

Errors thrown inside `onEvent` are ignored, so an email outage never blocks a sign-in. Send mail from a queue if delivery is slow, since the request waits for `onEvent` to finish.

## Step 7: Security headers and production settings

Most of the security work is done for you; what's left is making sure your site's headers don't block the components, choosing a verifier, and tuning a few defaults.

### Content Security Policy

The components put `<style>` elements inside their shadow DOM, and CSP applies to those. If your policy has a strict `style-src`, the components render unstyled. The current release needs:

```
Content-Security-Policy:
  script-src 'self';
  style-src 'self' 'unsafe-inline';
  connect-src 'self';
```

- `script-src 'self'`: serve the bundle from your own domain (Step 3), not a CDN.
- `style-src 'unsafe-inline'`: required for the components' shadow-DOM styles until the library supports nonces or constructable stylesheets (a known gap).
- `connect-src 'self'`: the components only call your own `/passkeys` endpoints.

If your policy already allows inline styles, nothing changes.

### Same origin, CSRF and CORS

- **Serve the API and the pages from the same origin.** The client sends cookies with `credentials: 'same-origin'`, so a separate API domain isn't supported yet.
- **CSRF is handled.** Every state-changing request must carry the `X-PasskeyUX: 1` header, which the client always sends. A cross-site page can't add that header without a CORS preflight, so forged requests fail with 403.
- **Don't loosen CORS for `/passkeys`.** If a gateway or framework adds `Access-Control-Allow-Origin: *` or allows that header from other origins, the CSRF protection weakens. Keep `/passkeys` same-origin only.

### HTTPS and cookies

- WebAuthn only works on HTTPS (or `http://localhost`).
- Set your session cookie `Secure`, `HttpOnly` and `SameSite=Lax`.
- Behind a load balancer or reverse proxy, tell Express so secure cookies are issued: `app.set('trust proxy', 1)`.
- Regenerate the session id at every sign-in (the `onSignIn` example in Step 3 does this).

### Choose a verifier

The verifier decides whether a passkey response is genuine. You have two options:

|  | Built-in (default) | SimpleWebAuthn adapter |
| --- | --- | --- |
| Dependencies | None | `@simplewebauthn/server` v14 |
| Algorithms | ES256, ES384, ES512, EdDSA, RS256 | Same |
| Attestation statements | Not checked (requests `none`) | Checked when present |
| Maturity | New code; have it reviewed before production | Widely used, maintained library |
| Tested | 25 unit + 3 browser tests | Same tests, all passing |

To switch, install SimpleWebAuthn and pass the adapter to the router:

```bash
npm install @simplewebauthn/server
```

```js
import { simpleWebAuthnVerifier } from 'passkeyux/simplewebauthn';

const passkeys = createPasskeyRouter({
  // ...everything from Step 3
  verifier: simpleWebAuthnVerifier(),
});
```

Passkeys registered with either verifier keep working after switching; both store the public key in the same format. The adapter prints one line (`Using simpleWebAuthnVerifier with attestation ...`) when it is created.

### Defaults you may want to change

| Option | Default | When to change |
| --- | --- | --- |
| `reauth.maxAgeSeconds` | `300` (5 min) | Shorter for high-risk accounts; longer if users find the prompt annoying |
| `reauth.requireForRegistration` / `requireForDeletion` | `true` | Leave on. About 70% of sites in the study skipped this, which lets someone with a hijacked session add their own passkey |
| `reauth.maxPasswordAttempts` | `5` per 15 min | Match your login rate limit |
| `userVerification` | `'required'` | `'preferred'` only if you must support security keys without a PIN |
| `timeoutMs` | `300000` | How long a passkey prompt and its challenge stay valid |
| `aaguidNames` | built-in list | Add names for authenticators your users have, e.g. a corporate security key model |

### Rate limiting

The library rate-limits password reauth only. Put your usual rate limiter in front of `/passkeys` as well, especially `/passkeys/signin/options`, which needs no login:

```js
import rateLimit from 'express-rate-limit';
app.use('/passkeys', rateLimit({ windowMs: 60_000, limit: 60 }), passkeys);
```

## Step 8: Test it

Test in three layers: a virtual authenticator for quick checks, real devices before launch, and the edge cases that protect users from lockout and account takeover.

### 1. Quick checks with Chrome DevTools

Chrome can simulate an authenticator, so you don't need Touch ID or a phone while developing.

1. Open your site on `http://localhost`, then DevTools (Cmd+Option+I on Mac, Ctrl+Shift+I on Windows).
2. Open the **WebAuthn** panel: the ⋮ menu → More tools → WebAuthn.
3. Tick **Enable virtual authenticator environment**, then add an authenticator with protocol **ctap2**, transport **internal**, and both **Supports resident keys** and **Supports user verification** ticked.
4. Create a passkey in account settings. It appears in the panel's credential list.
5. Sign out and sign in with the button. With the virtual authenticator, the autofill request may complete on its own as soon as the sign-in page loads; that is expected and confirms autofill works.

### 2. Real devices

| Device | What to try |
| --- | --- |
| Mac with Touch ID (Safari and Chrome) | Create, sign in with the button, sign in from autofill |
| Windows Hello (Edge or Chrome) | Create, sign in |
| iPhone or Android phone | Create on the phone; sign in on a laptop by scanning the QR code (cross-device, F10/F20) |
| Security key, e.g. YubiKey | Create (choose "Use a different device / security key" in the prompt) and sign in (F09/F21) |
| An old browser without WebAuthn support | Check the sign-in button hides and the manager's create button is disabled with an explanation |

### 3. Edge cases to confirm

- [ ] Signing in with a password then creating a passkey within 5 minutes needs no extra prompt.
- [ ] After 5 minutes, creating or deleting a passkey shows "Confirm it's you"; cancelling leaves everything unchanged.
- [ ] Deleting the last passkey of an account **with** a password shows a warning but works.
- [ ] Deleting the last passkey of an account **without** a password is blocked, in the UI and with a 409 from the API.
- [ ] One user can't see or delete another user's passkeys (try the `DELETE /passkeys/credentials/<id>` request from another account: expect 404).
- [ ] A passkey deleted on your site but still in a password manager gives a clear error, not a crash.
- [ ] Security emails arrive for added and removed passkeys.

### 4. Run the factor audit

On each page, open the browser console and run:

```js
const { auditFactors } = await import('/js/passkeys.js');
auditFactors();
// { present: ['F02','F17','F18','F19'], missingFromMvp: [...], vector: { F01: 1, F02: 3, ... } }
await (await fetch('/passkeys/factors')).json();
// { factors: { F08: true, F13: true, F26: true, ... } }
```

The sign-in page should report F02, F17, F18 and F19; the settings page F01, F02, F08, F23, F24 and F28. The server should report F13 and F26 as `true` unless you turned reauth off.

### Automated tests

The library's own suite (`npm test` in the repo) runs a software authenticator against the server and Playwright with Chromium's virtual authenticator against a demo site. You can reuse the same approach in your end-to-end tests: `examples/demo` and `test/e2e/demo.e2e.test.mjs` show how to attach a virtual authenticator with the Chrome DevTools Protocol.

## Launch checklist

Tick these off before turning passkeys on for real users.

**Configuration**

- [ ] `rpId` is your registrable domain and won't change; every origin that shows passkey UI is in `origins`.
- [ ] Site served over HTTPS; session cookie is `Secure`, `HttpOnly`, `SameSite=Lax`; `trust proxy` set if behind a proxy.
- [ ] `store` is your database `PasskeyStore` (not the memory default).
- [ ] `ceremonies` is a shared store (Redis or SQL) if you run more than one server process.
- [ ] `hasOtherSignInMethod` and `verifyPassword` are wired to your user model.
- [ ] `markAuthenticated(req)` is called after every non-passkey sign-in.
- [ ] `onSignIn` regenerates the session id.

**Security**

- [ ] Verifier decided: the built-in one has been reviewed, or you switched to the SimpleWebAuthn adapter.
- [ ] Reauth for adding and deleting passkeys is left on.
- [ ] Security emails are sent for `passkey.created` and `passkey.deleted`.
- [ ] A rate limiter sits in front of `/passkeys`.
- [ ] CSP allows the components (`script-src 'self'`, `style-src 'unsafe-inline'`), and CORS is not opened up for `/passkeys`.

**User experience**

- [ ] Sign-in page: passkey button above the password form; username field wrapped for autofill; `passkey-error` shown somewhere.
- [ ] Settings page: promo and manager present, passkeys above the password section.
- [ ] Brand colours set through `--pkux-*` variables, checked in light and dark mode.
- [ ] Real-device and edge-case tests from Step 8 pass.
- [ ] Support team knows how to help a user who lost their only device (account recovery still goes through your existing process).

## Troubleshooting

Most problems come from configuration (RP ID, origins, sessions) rather than the components. Find the symptom, then the fix.

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Server won't start: `origin ... is not within rpId ...` | An origin's host isn't the RP ID or a subdomain of it | Use the registrable domain as `rpId`, e.g. `example.com` for `https://app.example.com` |
| Every verify returns `VERIFICATION_FAILED` | The browser's origin isn't in `origins` (often `www.` vs bare domain, or a different port in development) | Add the exact origin, scheme and port included |
| `CEREMONY_EXPIRED` on verify | The challenge was used already, took longer than 5 minutes, or was issued by another server process | Use a shared `CeremonyStore` behind a load balancer; raise `timeoutMs` if users are slow |
| `403 Missing x-passkeyux header` | A request didn't come from the library's client, or a proxy stripped the header | Call the API through `PasskeyClient`; allow the header through your proxy |
| `REAUTH_REQUIRED` right after logging in with a password | `markAuthenticated(req)` isn't called in your login handler | Add it after the session is created (Step 3) |
| Reauth dialog shows no options | The user has no passkeys and you didn't pass `verifyPassword` | Pass `verifyPassword`, or have the user sign in again to restart the window |
| `expressSessionAdapter: req.session is missing` | Session middleware mounted after the router, or not at all | `app.use(session(...))` before `app.use('/passkeys', ...)` |
| `NOT_SIGNED_IN` on the settings page | `getUser` returns `null` (wrong session key, or cookie not sent) | Check `req.session` in `getUser`; serve API and pages from the same origin |
| Components appear unstyled | CSP blocks inline styles | Add `'unsafe-inline'` to `style-src` (Step 7) |
| Components don't appear at all | Bundle not loaded or served with the wrong content type | Check `/js/passkeys.js` returns JavaScript (`text/javascript`) and the tag is `type="module"` |
| No passkey suggestions in the username field | Browser lacks autofill support, the input isn't inside `<passkey-username-field>`, or the user has no passkey for this site | Check `data-conditional` on the element: `listening`, `unavailable` or `error` |
| "A passkey for this account already exists on this device" | The authenticator already holds a passkey for this account | Expected; the user can use the existing one or pick another device |
| "This passkey isn't registered with this account" | The user deleted the passkey on your site but their password manager still offers it | Expected; ask them to remove it from their password manager too |
| `409 LAST_PASSKEY` | Deleting the only passkey of an account with no other sign-in method | Expected; add another passkey or a password first. If the user does have a password, check `hasOtherSignInMethod` |
| Sign-in works but the user isn't logged in | `onSignIn` didn't set your session, or set it on a session that was then discarded | Set the session field inside `onSignIn` (after `regenerate`, if you use it) |
| Passkey prompt never appears on a phone or old browser | WebAuthn not supported; the button hides itself | Expected; the fallback form remains |

The router deliberately hides the exact verification reason from the browser. To see it in your server logs, wrap the verifier:

```js
import { builtinVerifier } from 'passkeyux/server';

const loggingVerifier = {
  verifyRegistration: (i) => builtinVerifier.verifyRegistration(i).catch((e) => { console.warn('registration rejected:', e.message); throw e; }),
  verifyAuthentication: (i) => builtinVerifier.verifyAuthentication(i).catch((e) => { console.warn('sign-in rejected:', e.message); throw e; }),
};
// createPasskeyRouter({ ..., verifier: loggingVerifier })
```

## Reference

Everything the library exposes, for lookup once the steps above are done.

### createPasskeyRouter(options)

| Option | Type | Default | Notes |
| --- | --- | --- | --- |
| `rpId` | string | required | Registrable domain, e.g. `example.com` |
| `rpName` | string | required | Shown in some passkey prompts |
| `origins` | string or string\[\] | required | Exact origins, scheme and port included |
| `getUser(req)` | function | required | Returns `{ id, name, displayName? }` or `null` |
| `onSignIn(req, res, userId)` | function | required | Create your session |
| `session` | `SessionAdapter` | required | `expressSessionAdapter(key?)` or your own `{ getLastAuthAt, setLastAuthAt }` |
| `store` | `PasskeyStore` | memory | Your database store |
| `ceremonies` | `CeremonyStore` | memory | Shared store for multi-server setups |
| `verifier` | `Verifier` | built-in | e.g. `simpleWebAuthnVerifier()` |
| `hasOtherSignInMethod(userId)` | function | returns `false` | Drives the last-passkey guard |
| `verifyPassword(req, userId, pw)` | function | none | Enables password reauth |
| `reauth.maxAgeSeconds` | number | `300` | Reauth window |
| `reauth.requireForRegistration` | boolean | `true` | F13 |
| `reauth.requireForDeletion` | boolean | `true` | F26 |
| `reauth.maxPasswordAttempts` | number | `5` | Per user per window |
| `reauth.passwordAttemptWindowSeconds` | number | `900` |  |
| `userVerification` | `'required'` or `'preferred'` | `'required'` |  |
| `timeoutMs` | number | `300000` | Prompt and challenge lifetime |
| `aaguidNames` | object | `{}` | Extra authenticator names by AAGUID |
| `basePath` | string | none | Prefix to strip when not mounted with Express |
| `onEvent(event)` | function | none | See Step 6 |

The returned router also has `markAuthenticated(req)`, `factors()` and a read-only `store`.

### Components

| Element | Attributes | Events | Factors |
| --- | --- | --- | --- |
| `<passkey-signin-button>` | `api`, `redirect` | `passkey-signin` | F17 |
| `<passkey-username-field>` | `api`, `redirect`, `name` | `passkey-signin`, `passkey-error` | F18 |
| `<passkey-fallback>` | none | none | F19 |
| `<passkey-auth-methods>` | none (children use `slot="passkeys"`) | none | F02 |
| `<passkey-promo>` | `api`, `dismissible` | `passkey-created`, `passkey-promo-dismissed` | F01 |
| `<passkey-manager>` | `api` | `passkey-created`, `passkey-deleted` | F08, F23, F24, F28 |
| `<passkey-reauth-dialog>` | opened automatically | none | F13, F26 |

`api` defaults to `/passkeys`. All events bubble out of the shadow DOM, so you can listen on `document`.

### JavaScript exports (`passkeyux/elements`)

| Export | Purpose |
| --- | --- |
| `getClient(base?)` | Shared `PasskeyClient`: `list()`, `register()`, `signIn({ conditional })`, `remove(id)`, `reauthWithPasskey()`, `reauthWithPassword(pw)`, `withReauth(fn)` |
| `setReauthHandler(fn)` | Replace the "Confirm it's you" dialog |
| `auditFactors(root?)` | Factor audit of a page |
| `isWebAuthnSupported()`, `isConditionalMediationAvailable()` | Feature checks |
| `PasskeyApiError`, `ReauthCancelledError` | Error classes; `PasskeyApiError.code` holds the server's error code |
| `defineAll()` | Registers the elements (runs automatically on import) |

### HTTP endpoints (under your mount path)

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `POST /register/options` | Signed in + fresh auth | Start creating a passkey |
| `POST /register/verify` | Signed in | Finish creating a passkey |
| `POST /signin/options` | None | Start passkey sign-in |
| `POST /signin/verify` | None | Finish sign-in; calls `onSignIn` |
| `POST /reauth/options` | Signed in | Start "Confirm it's you" with a passkey |
| `POST /reauth/verify` | Signed in | Finish it |
| `POST /reauth/password` | Signed in | "Confirm it's you" with a password |
| `GET /credentials` | Signed in | List the user's passkeys |
| `DELETE /credentials/:id` | Signed in + fresh auth | Delete a passkey (last-passkey guard applies) |
| `GET /factors` | None | Server-side factor manifest |

Non-GET requests need the `X-PasskeyUX: 1` header. Errors use `{ "error": { "code", "message" } }` with these codes: `NOT_SIGNED_IN`, `REAUTH_REQUIRED`, `LAST_PASSKEY`, `NOT_FOUND`, `CEREMONY_EXPIRED`, `VERIFICATION_FAILED`, `ALREADY_REGISTERED`, `BAD_REQUEST`, `RATE_LIMITED`, `INTERNAL`.

### Not built yet

Education popover (F03/F04), official FIDO passkey icon (F05), passkey-first sign-up (F06), upgrade prompt after password login (F07), a dedicated "Add a security key" button (F09), account-recovery integration (F11), renaming passkeys (F15), built-in notification adapters (F14/F16/F27), mobile-app passkey sharing files (F22), automatic cleanup in password managers via the WebAuthn Signal API (F25), and translations.

For a quick overview, see the [README](../README.md).
