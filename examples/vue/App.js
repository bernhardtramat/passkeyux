/**
 * The demo site as a single-page Vue 3 app: sign-in and account settings with
 * client-side transitions. Written with render functions (h) so it builds with
 * esbuild alone
 */
import { defineComponent, h, onMounted, ref } from 'vue';
import {
  PasskeyAuthMethods,
  PasskeyFallback,
  PasskeyManager,
  PasskeyPromo,
  PasskeySignInButton,
  PasskeyUsernameField,
  usePasskeys,
  usePasskeySupport,
} from '@passkeyux/vue';

const post = (path, fields) => fetch(path, { method: 'POST', body: new URLSearchParams(fields) });

const SignIn = defineComponent({
  emits: ['signedIn'],
  setup(_props, { emit }) {
    const error = ref('');
    const { supported } = usePasskeySupport();

    const submit = async (event, path) => {
      event.preventDefault();
      error.value = '';
      const res = await post(path, new FormData(event.currentTarget));
      if (new URL(res.url).searchParams.has('error')) error.value = 'That didn’t work. Check the username and password.';
      else emit('signedIn');
    };

    return () =>
      h('main', { class: 'narrow' }, [
        h('h1', 'Sign in'),
        error.value ? h('p', { class: 'err', role: 'alert' }, error.value) : null,
        supported.value === false ? h('p', { class: 'muted' }, 'This browser doesn’t support passkeys.') : null,
        h('section', { class: 'card' }, [
          h(PasskeyAuthMethods, null, () => [
            h(PasskeyFallback, null, () => [
              h('form', { onSubmit: (e) => submit(e, '/auth/password') }, [
                h('label', { for: 'username' }, 'Username'),
                h(
                  PasskeyUsernameField,
                  { onSignIn: () => emit('signedIn'), onError: (m) => (error.value = m) },
                  () => [h('input', { id: 'username', name: 'username', required: true })],
                ),
                h('label', { for: 'password' }, 'Password'),
                h('input', { id: 'password', name: 'password', type: 'password', autocomplete: 'current-password', required: true }),
                h('button', { class: 'plain', type: 'submit' }, 'Sign in with password'),
              ]),
            ]),
            // Written last, rendered first (F02). No redirect: Vue handles the transition.
            h(PasskeySignInButton, { slot: 'passkeys', onSignIn: () => emit('signedIn') }),
          ]),
        ]),
        h('details', { class: 'card' }, [
          h('summary', 'New here? Create a demo account'),
          h('form', { onSubmit: (e) => submit(e, '/auth/signup') }, [
            h('label', { for: 'su-user' }, 'Username'),
            h('input', { id: 'su-user', name: 'username', autocomplete: 'username', required: true }),
            h('label', { for: 'su-pass' }, ['Password ', h('span', { class: 'muted' }, '(leave empty for a passkey-only account)')]),
            h('input', { id: 'su-pass', name: 'password', type: 'password', autocomplete: 'new-password' }),
            h('button', { class: 'plain', type: 'submit' }, 'Create account'),
          ]),
        ]),
      ]);
  },
});

const Account = defineComponent({
  props: { me: { type: Object, required: true } },
  emits: ['signedOut'],
  setup(props, { emit }) {
    const notice = ref('');
    // The composable stays in sync with <PasskeyManager> and <PasskeyPromo>.
    const { passkeys, loading } = usePasskeys();
    const signOut = async () => {
      await post('/auth/logout');
      emit('signedOut');
    };

    return () =>
      h('main', [
        h('div', { class: 'top' }, [h('h1', 'Account settings'), h('button', { class: 'plain', onClick: signOut }, 'Sign out')]),
        h('p', { class: 'muted' }, [
          'Signed in as ',
          h('strong', props.me.username),
          loading.value ? null : h('span', { id: 'count' }, ` · ${passkeys.value.length} ${passkeys.value.length === 1 ? 'passkey' : 'passkeys'}`),
        ]),
        notice.value ? h('p', { id: 'notice', role: 'status' }, notice.value) : null,
        h(PasskeyPromo, { dismissible: true, onCreated: (p) => (notice.value = `Added “${p.name}”.`) }),
        h(PasskeyAuthMethods, null, () => [
          h('section', { class: 'card' }, [
            h('h2', { style: 'margin:0 0 .25rem;font-size:1.2rem' }, 'Password'),
            h('p', { class: 'muted', style: 'margin:0' }, props.me.hasPassword ? 'A password is set for this account.' : 'No password. This account signs in with passkeys only.'),
          ]),
          h(PasskeyManager, {
            slot: 'passkeys',
            onCreated: (p) => (notice.value = `Added “${p.name}”.`),
            onDeleted: (p, wasLast) => (notice.value = wasLast ? `Removed “${p.name}”, your last passkey.` : `Removed “${p.name}”.`),
          }),
        ]),
      ]);
  },
});

export const App = defineComponent({
  setup() {
    const me = ref(undefined); // undefined = loading, null = signed out
    const load = async () => (me.value = await (await fetch('/api/me')).json());
    onMounted(load);
    return () =>
      me.value === undefined ? null : me.value ? h(Account, { me: me.value, onSignedOut: load }) : h(SignIn, { onSignedIn: load });
  },
});
