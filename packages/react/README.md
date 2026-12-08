# @passkeyux/react

React components and hooks for PasskeyUX. They are thin wrappers over the
Web Components in `@passkeyux/elements`: same UI, same factors, same server
API, with props and callbacks instead of attributes and DOM events.

- Works with React 18 and 19.
- Safe to import during server-side rendering (Next.js, Remix). The Web Components
  are loaded in the browser after hydration; the module starts with `'use client'`.
- No JSX build step and no dependencies beyond React and the elements package.

## Install

```bash
npm install @passkeyux/react   # brings in @passkeyux/elements and core
```

The server side is unchanged: mount `createPasskeyRouter` as described in
[docs/adding-passkeys.md](../../docs/adding-passkeys.md).

## Sign-in page

```jsx
import { PasskeyAuthMethods, PasskeyFallback, PasskeySignInButton, PasskeyUsernameField } from '@passkeyux/react';

function SignIn() {
  const navigate = useNavigate();
  const done = () => navigate('/account');

  return (
    <PasskeyAuthMethods>
      <PasskeySignInButton slot="passkeys" onSignIn={done} />
      <PasskeyFallback>
        <form onSubmit={passwordLogin}>
          <PasskeyUsernameField onSignIn={done} onError={setError}>
            <input name="email" type="email" autoComplete="email" />
          </PasskeyUsernameField>
          <input name="password" type="password" autoComplete="current-password" />
          <button>Sign in</button>
        </form>
      </PasskeyFallback>
    </PasskeyAuthMethods>
  );
}
```

Use `onSignIn` for client-side routing. Pass `redirect="/account"` instead if you
want a full page load (same-origin URLs only).

## Account settings

```jsx
import { PasskeyAuthMethods, PasskeyManager, PasskeyPromo } from '@passkeyux/react';

<PasskeyPromo dismissible onCreated={(p) => toast(`Added ${p.name}`)} />
<PasskeyAuthMethods>
  <PasswordSettings />
  <PasskeyManager
    slot="passkeys"
    onCreated={(passkey) => {}}
    onDeleted={(passkey, wasLast) => {}}
  />
</PasskeyAuthMethods>
```

## Components

| Component | Props (besides `api`, `className`, `style`, `id`, `slot`) | Factors |
|---|---|---|
| `PasskeySignInButton` | `redirect`, `onSignIn()` | F17 |
| `PasskeyUsernameField` | `redirect`, `name`, `onSignIn()`, `onError(message)`, `children` (your `<input>`) | F18 |
| `PasskeyFallback` | `children` | F19 |
| `PasskeyAuthMethods` | `children`; give passkey children `slot="passkeys"` | F02 |
| `PasskeyPromo` | `dismissible`, `onCreated(passkey)`, `onDismissed()` | F01 |
| `PasskeyManager` | `onCreated(passkey)`, `onDeleted(passkey, wasLast)` | F08, F23, F24, F28 |
| `PasskeyProvider` | `api`: sets the API base for everything below it (default `/passkeys`) | |

The "Confirm it's you" dialog (F13/F26) opens automatically when the server asks for it.

## Hooks

```jsx
const { supported, autofill } = usePasskeySupport();   // null while checking

const { passkeys, hasOtherSignInMethod, loading, error, refresh, create, remove, signIn } = usePasskeys();
```

`usePasskeys` is for custom UI. `create`, `remove` and `signIn` never throw: they
resolve `null`/`false` when the user cancels or the server refuses, and put a
user-facing message in `error` (cancelling a prompt is not an error). `create` and
`remove` run the reauth step when needed. The list stays in sync with
`PasskeyManager` and `PasskeyPromo` on the same page.

## Styling

Theme with the same `--pkux-*` CSS variables and `::part()` selectors as the Web
Components. `className` and `style` apply to the custom element itself.

## Notes

- Before the Web Components load (and in server-rendered HTML), `PasskeyAuthMethods`
  shows its children in markup order; the passkey slot moves to the top once loaded.
- `PasskeyUsernameField` adds `webauthn` to its input's `autocomplete`. Give it one
  `<input>` child and keep that input mounted.
- TypeScript: custom-element tags are created with `createElement`, so no JSX
  intrinsic-element declarations are needed.

## Example

`examples/react` is the demo site as a single-page React app:

```bash
npm install
npm run demo:react     # http://localhost:3000/react
```
