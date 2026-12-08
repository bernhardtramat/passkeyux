/**
 * Vue 3 bindings for PasskeyUX.
 * ---------------------
 * The components are thin wrappers over the Web Components in
 * @passkeyux/elements: they render the custom element, pass props as
 * attributes and re-emit the elements' DOM events as Vue events.
 * ----------------------
 * The elements bundle touches browser globals (HTMLElement) when it loads, so
 * it is imported lazily in onMounted. That keeps this module safe for
 * server-side rendering: the server renders the empty
 * custom-element tags and the browser upgrades them after hydration.
 * -----------------------
 * Written with render functions (h), so no template compiler and no
 * `isCustomElement` configuration are needed.
 * ------------------------
 * Vue's component and reactivity functions.
 * h is Vue's render-function helper
 */
import {
  defineComponent,
  h,
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  readonly,
  ref,
  shallowRef,
  type App,
  type InjectionKey,
  type Ref,
} from 'vue';
import type { PasskeySummary } from '@passkeyux/core';

type ElementsModule = typeof import('@passkeyux/elements');

let loading: Promise<ElementsModule> | null = null;

/**
 * loadElements is the same lazy, load-once import as in react, for the same reason; 
 * the elements can't be evaluated during server-side rendering
 */
export function loadElements(): Promise<ElementsModule> {
  return (loading ??= import('@passkeyux/elements'));
}

/** API base */

/**
 * Vue's provide/inject replaces React's context
 * PASSKEY_API_KEY is a unique symbol, typed so inject returns a string
 * A symbol can't clash with other libraries
 */
export const PASSKEY_API_KEY: InjectionKey<string> = Symbol('passkeyux-api');
const DEFAULT_API = '/passkeys';

/** Sets the path for a component's subtree (call it in setup) */
export function providePasskeyApi(api: string): void {
  provide(PASSKEY_API_KEY, api);
}

/** An explicit prop first, then the nearest provided value, then "/passkey" */
function useApi(override?: string): string {
  return override ?? inject(PASSKEY_API_KEY, DEFAULT_API);
}

/** 
 * The Vue counterpart of React's useElementEevnts. el is a template ref the component attaches to its custom element  
 * onMounted runs only in the browser after the element exists: it loads the elements and attaches a DOM listener per event remembering each so it can be removed
 * onBeforeUnmount removes them. Unlike React, Vue's setup runs once per component instance and the emit function never changes
 */
type Listeners = Record<string, (event: CustomEvent) => void>;

function useElement(listeners: Listeners = {}): Ref<HTMLElement | null> {
  const el = ref<HTMLElement | null>(null);
  const bound: [string, EventListener][] = [];
  onMounted(() => {
    void loadElements();
    const node = el.value;
    if (!node) return;
    for (const [name, fn] of Object.entries(listeners)) {
      const listener: EventListener = (event) => fn(event as CustomEvent);
      node.addEventListener(name, listener);
      bound.push([name, listener]);
    }
  });
  onBeforeUnmount(() => {
    const node = el.value;
    for (const [name, listener] of bound) node?.removeEventListener(name, listener);
    bound.length = 0;
  });
  return el;
}

/**
 * Shared prop definitions
 * default: undefined keeps an unset prop truly absent so no empty attribute is rendered
 * const keeps the literal types for Vue's propr inference
 */
const apiProp = { type: String, default: undefined } as const;
const redirectProp = { type: String, default: undefined } as const;

/** COMPONENTS */
/** 
 * F17: "Sign in with a passkey" button.
 * defineComponent: gives TypeScript inference for props and emits; name shows in Vue DevTools
 * emits: declares the sign-in event
 * setup: resolves the API path, wires the element's passkey-signin DOM event to emit('signIn')
 * The render function reads props.api again so a changed api prop updates the attribute  
 */
export const PasskeySignInButton = defineComponent({
  name: 'PasskeySignInButton',
  props: {
    api: apiProp,
    /** Same-origin URL to load after sign-in. Omit it and listen to `sign-in` for client-side routing. */
    redirect: redirectProp,
  },
  emits: { signIn: () => true },
  setup(props, { emit }) {
    const api = useApi(props.api);
    const el = useElement({ 'passkey-signin': () => emit('signIn') });
    return () => h('passkey-signin-button', { ref: el, api: props.api ?? api, redirect: props.redirect });
  },
});

/**
 * F18. The app's <input> arrives through default slots.default?.() renders it inside the custom element
 * Two event: sign-in and error with the message, validated as a string
 */
export const PasskeyUsernameField = defineComponent({
  name: 'PasskeyUsernameField',
  props: {
    api: apiProp,
    redirect: redirectProp,
    /** Name of the input created for you when the slot is empty. */
    name: { type: String, default: undefined },
  },
  emits: {
    signIn: () => true,
    /** Autofill sign-in failed, e.g. the chosen passkey was deleted on this site. */
    error: (message: string) => typeof message === 'string',
  },
  setup(props, { emit, slots }) {
    const api = useApi(props.api);
    const el = useElement({
      'passkey-signin': () => emit('signIn'),
      'passkey-error': (e) => emit('error', (e.detail as { message: string }).message),
    });
    return () =>
      h('passkey-username-field', { ref: el, api: props.api ?? api, redirect: props.redirect, name: props.name }, slots.default?.());
  },
});

/** F02: children with `slot="passkeys"` always render above the others. */
export const PasskeyAuthMethods = defineComponent({
  name: 'PasskeyAuthMethods',
  setup(_props, { slots }) {
    const el = useElement();
    return () => h('passkey-auth-methods', { ref: el }, slots.default?.());
  },
});

/** F19: an "Other ways to sign in" group for your password form and other methods. */
export const PasskeyFallback = defineComponent({
  name: 'PasskeyFallback',
  setup(_props, { slots }) {
    const el = useElement();
    return () => h('passkey-fallback', { ref: el }, slots.default?.());
  },
});

/** F01: promotion card, shown only while the user has no passkey. Emits `created`, `dismissed`. */
export const PasskeyPromo = defineComponent({
  name: 'PasskeyPromo',
  props: {
    api: apiProp,
    /** Show a "Not now" button; the choice is remembered in this browser. */
    dismissible: { type: Boolean, default: false },
  },
  emits: {
    created: (passkey: PasskeySummary) => !!passkey,
    dismissed: () => true,
  },
  setup(props, { emit }) {
    const api = useApi(props.api);
    const el = useElement({
      'passkey-created': (e) => emit('created', (e.detail as { passkey: PasskeySummary }).passkey),
      'passkey-promo-dismissed': () => emit('dismissed'),
    });
    // Boolean attribute: present ("") or absent (undefined removes it), never "false".
    return () => h('passkey-promo', { ref: el, api: props.api ?? api, dismissible: props.dismissible ? '' : undefined });
  },
});

/** F08 / F23 / F24 / F28: the "Passkeys" settings section. Emits `created`, `deleted`. */
export const PasskeyManager = defineComponent({
  name: 'PasskeyManager',
  props: { api: apiProp },
  emits: {
    created: (passkey: PasskeySummary) => !!passkey,
    deleted: (passkey: PasskeySummary, wasLast: boolean) => !!passkey && typeof wasLast === 'boolean',
  },
  setup(props, { emit }) {
    const api = useApi(props.api);
    const el = useElement({
      'passkey-created': (e) => emit('created', (e.detail as { passkey: PasskeySummary }).passkey),
      'passkey-deleted': (e) => {
        const d = e.detail as { passkey: PasskeySummary; wasLast: boolean };
        emit('deleted', d.passkey, d.wasLast);
      },
    });
    return () => h('passkey-manager', { ref: el, api: props.api ?? api });
  },
});

/** Optional component form of providePasskeyApi(). */
export const PasskeyProvider = defineComponent({
  name: 'PasskeyProvider',
  props: { api: { type: String, required: true } },
  setup(props, { slots }) {
    providePasskeyApi(props.api);
    return () => slots.default?.();
  },
});

/** PLUGIN */


export interface PasskeyPluginOptions {
  /** API base for the whole app. Default "/passkeys". */
  api?: string;
  /** Register the components globally (PasskeyManager, ...). Default true. */
  components?: boolean;
}

/**
 * A standard Vue plugin app.use(PasskeyUX, { api: '/passkeys' })
 * app.provide sets the API path for the whole app (the same key useApi read)
 * ---------------
 * Use the PascalCase names in templates (<PasskeyManager />): the kebab-case
 * names (<passkey-manager>) are the underlying Web Components.
 * ---------------
 * By default every component is registered globally so templates can use <PasskeyManager /> without importing it
 * components: false skips this for apps that prefer local imports
 */
export const PasskeyUX = {
  install(app: App, options: PasskeyPluginOptions = {}) {
    if (options.api) app.provide(PASSKEY_API_KEY, options.api);
    if (options.components !== false) {
      app.component('PasskeySignInButton', PasskeySignInButton);
      app.component('PasskeyUsernameField', PasskeyUsernameField);
      app.component('PasskeyAuthMethods', PasskeyAuthMethods);
      app.component('PasskeyFallback', PasskeyFallback);
      app.component('PasskeyPromo', PasskeyPromo);
      app.component('PasskeyManager', PasskeyManager);
      app.component('PasskeyProvider', PasskeyProvider);
    }
  },
};

// ---------------------------------------------------------------- composables

export interface PasskeySupport {
  /** null while checking (and during server rendering). */
  supported: Readonly<Ref<boolean | null>>;
  /** Whether passkey autofill (conditional mediation) is available. */
  autofill: Readonly<Ref<boolean | null>>;
}

/** 
 * Feature detection. Call from setup(). 
 * Returns refs instead of plain values, the Vue connection, so templates update automatically
 * Readonly stops callers from overwriting the detected values
 */
export function usePasskeySupport(): PasskeySupport {
  const supported = ref<boolean | null>(null);
  const autofill = ref<boolean | null>(null);
  onMounted(async () => {
    const m = await loadElements();
    supported.value = m.isWebAuthnSupported();
    autofill.value = supported.value ? await m.isConditionalMediationAvailable() : false;
  });
  return { supported: readonly(supported), autofill: readonly(autofill) };
}

export interface UsePasskeysResult {
  passkeys: Readonly<Ref<readonly PasskeySummary[]>>;
  /** False means the server will refuse to delete the user's only passkey. */
  hasOtherSignInMethod: Readonly<Ref<boolean>>;
  loading: Readonly<Ref<boolean>>;
  /** User-facing message for the last failure, or null. Cancelling a prompt is not an error. */
  error: Readonly<Ref<string | null>>;
  refresh: () => Promise<void>;
  /** Creates a passkey (with the reauth step if needed). Resolves null if cancelled or failed. */
  create: (options?: { name?: string; hint?: 'security-key' | 'client-device' | 'hybrid' }) => Promise<PasskeySummary | null>;
  /** Deletes a passkey (with the reauth step if needed). Resolves false if cancelled or refused. */
  remove: (id: string) => Promise<boolean>;
  /** Opens the passkey sign-in prompt. Resolves true once the server has created the session. */
  signIn: () => Promise<boolean>;
}

/**
 * Headless access to the same API the components use, for custom UI. Call from
 * setup(). Stays in sync with <PasskeyManager> and <PasskeyPromo> on the page.
 */
export function usePasskeys(options: { api?: string } = {}): UsePasskeysResult {
  const api = useApi(options.api);
  const passkeys = shallowRef<readonly PasskeySummary[]>([]);
  const hasOtherSignInMethod = ref(false);
  const loading = ref(true);
  const error = ref<string | null>(null);

  async function refresh(): Promise<void> {
    const m = await loadElements();
    try {
      const r = await m.getClient(api).list();
      passkeys.value = r.passkeys;
      hasOtherSignInMethod.value = r.hasOtherSignInMethod;
      error.value = null;
    } catch (e) {
      // Signed out is a normal state (e.g. on the sign-in page), not an error.
      if (e instanceof m.PasskeyApiError && e.code === 'NOT_SIGNED_IN') {
        passkeys.value = [];
        hasOtherSignInMethod.value = false;
        error.value = null;
      } else {
        error.value = m.errorMessage(e);
      }
    } finally {
      loading.value = false;
    }
  }

  /** Runs an action; maps failures to `error` and resolves null instead of throwing. */
  async function run<T>(action: (client: ReturnType<ElementsModule['getClient']>) => Promise<T>): Promise<T | null> {
    const m = await loadElements();
    error.value = null;
    try {
      const result = await action(m.getClient(api));
      await refresh();
      return result;
    } catch (e) {
      error.value = m.errorMessage(e) || null; // '' when the user closed a prompt
      return null;
    }
  }

  const onChange = () => void refresh();
  const events = ['passkey-created', 'passkey-deleted', 'passkey-signin'];
  onMounted(() => {
    void refresh();
    events.forEach((name) => document.addEventListener(name, onChange));
  });
  onBeforeUnmount(() => events.forEach((name) => document.removeEventListener(name, onChange)));

  return {
    passkeys: readonly(passkeys) as Readonly<Ref<readonly PasskeySummary[]>>,
    hasOtherSignInMethod: readonly(hasOtherSignInMethod),
    loading: readonly(loading),
    error: readonly(error),
    refresh,
    create: (opts) => run((c) => c.withReauth(() => c.register(opts))),
    remove: async (id) => (await run((c) => c.withReauth(() => c.remove(id)))) !== null,
    signIn: async () => (await run((c) => c.signIn().then(() => true))) === true,
  };
}

export type { PasskeySummary } from '@passkeyux/core';
