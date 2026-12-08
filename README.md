# PasskeyUX

Drop-in passkey components built from the 28-factor framework in
**"Passkeys in the Wild: A Systematic Study of FIDO2 User Experience Consistency Across Websites"**
(Ramat, Kartchner, Clark & Seamons, SOUPS 2026).

Each component implements one or more factors with secure defaults, so a site gets
the consistent experience the FIDO Alliance Design Guidelines describe without
re-deciding every detail. Every component tags itself with `data-passkey-factor`,
so a page can be audited against the framework automatically.

- **Zero runtime dependencies.** WebAuthn verification is built on `node:crypto`.
- **Framework-agnostic UI.** Standard Web Components (Shadow DOM) that work in React, Vue, Angular or plain HTML.
- **Express-compatible server.** `app.use('/passkeys', createPasskeyRouter({...}))`.

## What's in the package

One package, `passkeyux`, with a separate import path for each part, so your server and browser code each load only what they use:

| Import | Runs in | What it is |
|---|---|---|
| `passkeyux/server` | Node | Relying-party middleware: options/verify endpoints, reauth policy, last-passkey guard, lifecycle events, stores |
| `passkeyux/elements` | Browser | Web Components + `PasskeyClient` (single ESM bundle, ~40 KB unminified) |
| `passkeyux/react` | Browser (React 18+) | React components and hooks wrapping the elements; SSR-safe ([guide](packages/react/README.md)) |
| `passkeyux/vue` | Browser (Vue 3.3+) | Vue 3 components and composables wrapping the elements; SSR-safe ([guide](packages/vue/README.md)) |
| `passkeyux/simplewebauthn` | Node (optional) | Verifier adapter that runs ceremonies through `@simplewebauthn/server` |
| `passkeyux` | Both | Factor registry (all 28), wire-protocol types, base64url, AAGUID names |

React, Vue and `@simplewebauthn/server` are optional peer dependencies: install only the one your app uses. The server and elements have no third-party runtime dependencies.

## MVP factor coverage (v0.1)

| Factor | Implemented by |
|---|---|
| F01 Promotion | `<passkey-promo>`: hides once the user has a passkey; optional "Not now" |
| F02 Priority | `<passkey-auth-methods>`: `slot="passkeys"` always renders first |
| F08 Settings-Setup | `<passkey-manager>` "Create a passkey" + `POST /register/*` |
| F13 Setup-Authentication | Server: `REAUTH_REQUIRED` outside a fresh-auth window (default 5 min). Client: `<passkey-reauth-dialog>` (passkey or password) then retries |
| F17 Sign-In-UI | `<passkey-signin-button>` |
| F18 Autofill-Feature | `<passkey-username-field>`: `autocomplete="username webauthn"` + conditional mediation, coordinated with modal requests |
| F19 Fallback-Authentication | `<passkey-fallback>`: labelled "Other ways to sign in" region |
| F23 Management-UI | `<passkey-manager>`: "Passkeys" section, one card per passkey (name from AAGUID, synced/device-bound, created, last used) |
| F24 Delete-Option | Delete button on each card + `DELETE /credentials/:id` |
| F26 Deletion-Authentication | Same reauth policy as F13, enforced server-side on delete |
| F28 Deletion-Confirmation | Confirm dialog; a warning on the last passkey; a hard guard (UI + `409 LAST_PASSKEY`) when the account has no other sign-in method |

Covered by default configuration: **F09, F10, F20, F21**. Registration never sets
`authenticatorAttachment`, and sign-in uses an empty `allowCredentials`, so security
keys and cross-device (hybrid) passkeys work. This addresses the "Selective
Implementers" gap described in the paper. **F12** (multiple passkeys) works through
`excludeCredentials`.

Groundwork for later factors: the `onEvent` hook (F14/F16/F27 notifications) and
the `hint` option on `register()` (F09 "Add a security key").

## Documentation

- [Adding passkeys to your website](docs/adding-passkeys.md): step-by-step integration guide (database store, server router, sign-in and settings pages, security headers, testing, launch checklist, troubleshooting, API reference).
- [React components and hooks](packages/react/README.md)
- [Vue components and composables](packages/vue/README.md)

## Install

```bash
npm install passkeyux
```

That one package covers the server, the Web Components, and the React and Vue wrappers. React or Vue apps import from `passkeyux/react` or `passkeyux/vue`; nothing else to install.

Optional: to verify passkeys with SimpleWebAuthn instead of the built-in verifier, also run `npm install @simplewebauthn/server` and use `passkeyux/simplewebauthn`.

Then follow [Adding passkeys to your website](docs/adding-passkeys.md), or use the snippets below.

## Run the demo from source

```bash
git clone https://github.com/bernhardtramat/passkeyux.git
cd passkeyux
npm install
npm run build
npm run demo          # http://localhost:3000 (zero-dependency node:http host app)
npm test              # unit + Playwright e2e (Chromium virtual authenticator)
```

The source is split into private workspace packages under `packages/` (`core`, `server`, `elements`, `react`, `vue`, `verifier-simplewebauthn`). `npm run build` builds them and assembles `packages/passkeyux`, the one package published to npm (`npm publish -w passkeyux`).

### Server (Express)

```js
import { createPasskeyRouter, expressSessionAdapter } from 'passkeyux/server';

const passkeys = createPasskeyRouter({
  rpId: 'example.com',
  rpName: 'Example',
  origins: 'https://example.com',
  session: expressSessionAdapter(),                     // stores lastAuthAt in req.session
  getUser: (req) => lookupUser(req.session.userId),      // { id, name, displayName? } | null
  onSignIn: (req, res, userId) => { req.session.userId = userId; },
  hasOtherSignInMethod: (userId) => userHasPassword(userId),       // F28
  verifyPassword: (req, userId, pw) => checkPassword(userId, pw),  // enables password reauth
  store: myPasskeyStore,                                 // implements PasskeyStore
  onEvent: (e) => notify(e),                             // F14 / F27
});
app.use('/passkeys', passkeys);

// In your own password login handler, start the reauth window:
await passkeys.markAuthenticated(req);
```

### UI

```html
<script type="module" src="/elements.js"></script>  <!-- serve node_modules/passkeyux/dist/elements/index.js, or import 'passkeyux/elements' in your bundler -->

<!-- Sign-in page -->
<passkey-auth-methods>
  <passkey-signin-button slot="passkeys" redirect="/account"></passkey-signin-button>
  <passkey-fallback>
    <form method="post" action="/login">
      <passkey-username-field redirect="/account"><input name="username"></passkey-username-field>
      <input name="password" type="password" autocomplete="current-password">
      <button>Sign in with password</button>
    </form>
  </passkey-fallback>
</passkey-auth-methods>

<!-- Account settings -->
<passkey-promo dismissible></passkey-promo>
<passkey-auth-methods>
  <section>…password settings…</section>
  <passkey-manager slot="passkeys"></passkey-manager>
</passkey-auth-methods>
```

All elements accept `api="/your/mount/path"` (default `/passkeys`).

**Events** (bubbling, composed): `passkey-created`, `passkey-deleted`, `passkey-signin`,
`passkey-error`, `passkey-promo-dismissed`.

**Theming:** set CSS custom properties on any ancestor: `--pkux-accent`, `--pkux-accent-text`,
`--pkux-text`, `--pkux-muted`, `--pkux-surface`, `--pkux-border`, `--pkux-danger`,
`--pkux-radius`, `--pkux-font`, `--pkux-gap`. Elements also expose `::part(button)`,
`::part(card)`, and similar. Copy, ordering and flows are deliberately **not**
configurable, because cross-site consistency is the point.

**Custom reauth UI:** `setReauthHandler(async (client, methods) => boolean)`.

### Auditing a page

```js
import { auditFactors } from 'passkeyux/elements';
auditFactors();            // { present: ['F01','F02',...], missingFromMvp: [...], vector: { F01: 3, ... } }
fetch('/passkeys/factors') // server-enforced policies
```

The vector uses the paper's ordinal encoding (3 = match, 1 = non-match). This is a
starting point for automated, longitudinal audits.

## Server API

| Route | Purpose | Factors |
|---|---|---|
| `POST /register/options` | Creation options (requires a signed-in user and fresh auth) | F08 F12 F13 |
| `POST /register/verify` | Verify and store a new passkey | F08 |
| `POST /signin/options` · `/signin/verify` | Discoverable sign-in (modal or conditional) | F17 F18 F20 F21 |
| `POST /reauth/options` · `/reauth/verify` | Step-up with one of the user's own passkeys | F13 F26 |
| `POST /reauth/password` | Step-up with password (rate-limited) | F13 F26 |
| `GET /credentials` | List for the management UI (no key material) | F23 |
| `DELETE /credentials/:id` | Delete (fresh auth required, last-passkey guard) | F24 F26 F28 |
| `GET /factors` | Server-side factor manifest | audit |

Every non-GET request must carry `X-PasskeyUX: 1`. That forces a CORS
preflight and protects cookie sessions from CSRF; `PasskeyClient` sends the
header for you.

## Security notes

- **Verifier.** The built-in verifier checks type, challenge (single-use, bound to a
  ceremony id, 5-min TTL), origin, `crossOrigin`, rpIdHash, UP/UV, BE/BS consistency,
  credential id match, signature (ES256/384/512, EdDSA, RS256), signature counter and
  userHandle. It requests `attestation: 'none'` and **does not validate attestation
  statements**. If you need attestation trust (e.g. enterprise allow-lists), implement
  the `Verifier` interface over `@simplewebauthn/server`. Get the built-in verifier
  independently reviewed before production use.
- **User handles** are random 32-byte values, never the account id or email.
- **Stores.** `MemoryPasskeyStore` and `MemoryCeremonyStore` are for development only.
  Implement `PasskeyStore` against your database, and use a shared `CeremonyStore`
  (e.g. Redis) if you run multiple instances.
- **Reauth window.** Defaults to 300 s after a strong authentication. Set it with
  `reauth.maxAgeSeconds`. Call `markAuthenticated(req)` after your own logins.
- **Last passkey.** `hasOtherSignInMethod` defaults to `false`, so the server refuses
  to delete a user's only passkey unless you tell it another method exists.

## Roadmap (beyond MVP)

F03/F04 education popover · F05 official FIDO passkey icon · F06 passkey-first sign-up ·
F07 post-login upgrade prompt (incl. conditional create) · F09 "Add a security key" button ·
F11 recovery integration · F14/F16/F27 notification adapters · F15 rename ·
F22 `assetlinks.json` / `apple-app-site-association` / related-origins generator ·
F25 WebAuthn Signal API cleanup · i18n · React wrappers · Playwright-based site auditor.

## Citation

```bibtex
@inproceedings{ramat2026passkeys,
  title     = {Passkeys in the Wild: A Systematic Study of {FIDO2} User Experience Consistency Across Websites},
  author    = {Ramat, Bernhardt and Kartchner, David and Clark, Michael and Seamons, Kent},
  booktitle = {Twenty-Second Symposium on Usable Privacy and Security (SOUPS 2026)},
  year      = {2026},
  publisher = {USENIX Association}
}
```

## License

MIT
