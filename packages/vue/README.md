# @passkeyux/vue

Vue 3 components and composables for PasskeyUX. They are thin wrappers over
the Web Components in `@passkeyux/elements`: same UI, same factors, same
server API, with props and Vue events instead of attributes and DOM events.

- Vue 3.3 or newer.
- Safe for server-side rendering (Nuxt, Vite SSR): the Web Components load in the
  browser on mount.
- Written with render functions, so no `isCustomElement` compiler setting is needed.

> Status: written against Vue's public API and type-checked, but the browser and SSR
> tests (`test/e2e/vue.e2e.test.mjs`) have not run yet, because Vue couldn't be
> installed where this package was written. Run `npm install && npm test` before relying on it.

## Install

```bash
npm install @passkeyux/vue   # brings in @passkeyux/elements and core
```

```js
// main.js
import { createApp } from 'vue';
import { PasskeyUX } from '@passkeyux/vue';

createApp(App).use(PasskeyUX, { api: '/passkeys' }).mount('#app');
```

The plugin sets the API path for the whole app and registers the components
globally. Use `app.use(PasskeyUX, { components: false })` and import the
components where you need them if you prefer local registration.

The server side is unchanged: mount `createPasskeyRouter` as described in
[docs/adding-passkeys.md](../../docs/adding-passkeys.md).

## Sign-in page

```vue
<script setup>
import { useRouter } from 'vue-router';
const router = useRouter();
const done = () => router.push('/account');
</script>

<template>
  <PasskeyAuthMethods>
    <PasskeySignInButton slot="passkeys" @sign-in="done" />
    <PasskeyFallback>
      <form @submit.prevent="passwordLogin">
        <PasskeyUsernameField @sign-in="done" @error="(msg) => (error = msg)">
          <input name="email" type="email" autocomplete="email" />
        </PasskeyUsernameField>
        <input name="password" type="password" autocomplete="current-password" />
        <button>Sign in</button>
      </form>
    </PasskeyFallback>
  </PasskeyAuthMethods>
</template>
```

Use `@sign-in` for client-side routing. Pass `redirect="/account"` instead if you
want a full page load (same-origin URLs only).

## Account settings

```vue
<template>
  <PasskeyPromo dismissible @created="(p) => toast(`Added ${p.name}`)" />
  <PasskeyAuthMethods>
    <PasswordSettings />
    <PasskeyManager
      slot="passkeys"
      @created="(passkey) => {}"
      @deleted="(passkey, wasLast) => {}"
    />
  </PasskeyAuthMethods>
</template>
```

Use the PascalCase names in templates. The kebab-case names (`<passkey-manager>`)
are the underlying Web Components.

## Components

| Component | Props | Events | Factors |
|---|---|---|---|
| `PasskeySignInButton` | `api`, `redirect` | `sign-in` | F17 |
| `PasskeyUsernameField` | `api`, `redirect`, `name`; default slot = your `<input>` | `sign-in`, `error(message)` | F18 |
| `PasskeyFallback` | default slot | | F19 |
| `PasskeyAuthMethods` | default slot; give passkey children `slot="passkeys"` | | F02 |
| `PasskeyPromo` | `api`, `dismissible` | `created(passkey)`, `dismissed` | F01 |
| `PasskeyManager` | `api` | `created(passkey)`, `deleted(passkey, wasLast)` | F08, F23, F24, F28 |
| `PasskeyProvider` | `api` (sets it for its subtree) | | |

`class`, `style`, `id` and `slot` pass through to the custom element. The "Confirm
it's you" dialog (F13/F26) opens automatically when the server asks for it.

## Composables

```js
import { usePasskeys, usePasskeySupport, providePasskeyApi } from '@passkeyux/vue';

const { supported, autofill } = usePasskeySupport();   // refs; null while checking

const { passkeys, hasOtherSignInMethod, loading, error, refresh, create, remove, signIn } = usePasskeys();
```

Call them from `setup()` or `<script setup>`. `passkeys`, `hasOtherSignInMethod`,
`loading` and `error` are read-only refs. `create`, `remove` and `signIn` never throw:
they resolve `null`/`false` when the user cancels or the server refuses, and put a
user-facing message in `error` (cancelling a prompt is not an error). `create` and
`remove` run the reauth step when needed. The list stays in sync with
`PasskeyManager` and `PasskeyPromo` on the same page.

`providePasskeyApi('/auth/passkeys')` in a component's `setup()` sets the API path
for that subtree, like `PasskeyProvider`.

## Styling

Theme with the same `--pkux-*` CSS variables and `::part()` selectors as the Web
Components. `class` and `style` apply to the custom element itself.

## Notes

- Before the Web Components load (and in server-rendered HTML), `PasskeyAuthMethods`
  shows its children in markup order; the passkey slot moves to the top once loaded.
- `PasskeyUsernameField` adds `webauthn` to its input's `autocomplete`. Give it one
  `<input>` and keep it mounted (no `v-if` on the input itself).

## Example

`examples/vue` is the demo site as a single-page Vue app:

```bash
npm install
npm run demo:vue     # http://localhost:3000/vue
```
