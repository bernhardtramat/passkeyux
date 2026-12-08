// Test fixture: a Vue UI built only from the usePasskeys composable (no components).
import { createApp, defineComponent, h } from 'vue';
import { usePasskeys } from '@passkeyux/vue';

const ComposableApp = defineComponent({
  setup() {
    const { passkeys, loading, error, create, remove, signIn, hasOtherSignInMethod } = usePasskeys();
    return () =>
      h('div', [
        h('p', { id: 'state' }, loading.value ? 'loading' : `${passkeys.value.length}:${hasOtherSignInMethod.value}`),
        h('p', { id: 'error' }, error.value ?? ''),
        h('button', { id: 'create', onClick: () => create({ name: 'Composable key' }) }, 'create'),
        h('button', { id: 'remove', onClick: () => remove(passkeys.value[0].id) }, 'remove'),
        h('button', { id: 'signin', onClick: async () => { document.title = `signin:${await signIn()}`; } }, 'signin'),
        h('ul', passkeys.value.map((p) => h('li', { key: p.id }, p.name))),
      ]);
  },
});

createApp(ComposableApp).mount('#root');
