/**
 * A React Server Components Marker
 * Frameworks like Next.js treat this file as client code, so components using hooks and effects aren't run as server components
 */
'use client';
/**
 * React bindings for PasskeyUX.
 *
 * The components are thin wrappers over the Web Components in
 * @passkeyux/elements: they render the custom element, pass props as
 * attributes and turn the elements' DOM events into callback props.
 *
 * The elements bundle touches browser globals (HTMLElement) when it loads, so
 * it is imported lazily inside effects. That keeps this module safe to import
 * during server-side rendering (Next.js, Remix): the server renders the empty
 * custom-element tags and the browser upgrades them after hydration.
 */
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { PasskeySummary } from '@passkeyux/core';

/** ElemenetsModule: the type of the whole elements package, without importing it at runtime */
type ElementsModule = typeof import('@passkeyux/elements');

/**
 * Loads the elements package with a dynamic import() the first time it is called and reuses the same promise afterwards
 * Loading it lazily  to make the package safe for server-side rendering because the elements define classes that extend 
 * HTMLElement which don't exist on a server. Importing them at the top would crash a Next.js or Re
 */
let loading: Promise<ElementsModule> | null = null;
export function loadElements(): Promise<ElementsModule> {
  return (loading ??= import('@passkeyux/elements'));
}

/**
 * A loosely typed alias for React.createElement
 * The package uses it instead of JSX so it needs no JSX build step
 * The loose type lets it create custom-element tags ('passkey-manager') with attributes like api
 * without declaring them in React's JSX types which differ between React 18 and 19
 */
const h = createElement as unknown as (
  type: unknown,
  props: Record<string, unknown> | null,
  ...children: ReactNode[]
) => ReactElement;

/** A react context holding the API path, defaulting to '/passkeys' */
const ApiContext = createContext<string>('/passkeys');
/**
 * <PasskeyProvider api="/auth/passkeys"> changes it for every component and hook below it
 * so an app with non-default mount path sets it once
 */
export interface PasskeyProviderProps {
  api: string;
  children?: ReactNode;
}
export function PasskeyProvider({ api, children }: PasskeyProviderProps): ReactElement {
  return h(ApiContext.Provider, { value: api }, children);
}

/** PLUMBING */
/** A custom hook shared by every component. ref will point at the rendered custom element */
type Handlers = Record<string, ((event: CustomEvent) => void) | undefined>;
function useElementEvents(handlers: Handlers) {
  const ref = useRef<HTMLElement | null>(null);
  /** 
   * latest: always holds the newest handlers. The effect without a dependency list runs after every render and updates it. 
   * This lets listeners call the current onSignIn prop without being removed and re-added on each render
   */
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  /**
   * Runs once after the element is in the page
   * Effects never run during server rendering, so this is where the elements load safely
   * Attaches one DOM listener per event name. Each listener looks up the latest handler at call time
   */
  useEffect(() => {
    void loadElements();
    const el = ref.current;
    if (!el) return;
    const bound = Object.keys(latest.current).map((name) => {
      const listener = (event: Event) => latest.current[name]?.(event as CustomEvent);
      el.addEventListener(name, listener);
      return [name, listener] as const;
    });
    return () => bound.forEach(([name, listener]) => el.removeEventListener(name, listener));
  }, []);
  /**
   * The returned cleanup removes the listerners when the component unmounts.
   * Under React's StrictMode, which mounts, unmounts, and remounts in development, this keeps exactly one listener per event
   */
  return ref;
}

/**
 * Props every component accepts
 * api: falls back to the provider's value
 * className: is passed as class.. react 19 maps className on custom elements but React 18 would set a literal classname attribute so class works for both
 * slot="passkey" is apssed through so PasskeyAuthMethods can order the elements with passkeys as the priority
 */
export interface CommonProps {
  api?: string;
  className?: string;
  style?: CSSProperties;
  id?: string;
  slot?: string;
}

function useCommon(props: CommonProps): Record<string, unknown> {
  const contextApi = useContext(ApiContext);
  return {
    api: props.api ?? contextApi,
    class: props.className,
    style: props.style,
    id: props.id,
    slot: props.slot,
  };
}

/** COMPONENTS */

/**
 * F17. Renders <passkey-signin-button> with the commone attributes, the ref and redirect
 * The element's passkey-signin DOM event becomes the onSignIn prop
 * With no redirect, an app routes in onSignIn (client)
 */
export interface PasskeySignInButtonProps extends CommonProps {
  redirect?: string;
  onSignIn?: () => void;
}

export function PasskeySignInButton(props: PasskeySignInButtonProps): ReactElement {
  const ref = useElementEvents({ 'passkey-signin': () => props.onSignIn?.() });
  return h('passkey-signin-button', { ...useCommon(props), ref, redirect: props.redirect });
}

/**
 * F18: wraps the username/email input and offers passkeys in its autofill menu.
 * The app's <input> is passed as children, so it stays a normal React-controlled input inside the element
 * passkey-error (an autofill sign-in failure) becomes onError(message)
 */
export interface PasskeyUsernameFieldProps extends CommonProps {
  redirect?: string;
  name?: string;
  onSignIn?: () => void;
  onError?: (message: string) => void;
  children?: ReactNode;
}

export function PasskeyUsernameField(props: PasskeyUsernameFieldProps): ReactElement {
  const ref = useElementEvents({
    'passkey-signin': () => props.onSignIn?.(),
    'passkey-error': (e) => props.onError?.((e.detail as { message: string }).message),
  });
  return h('passkey-username-field', { ...useCommon(props), ref, redirect: props.redirect, name: props.name }, props.children);
}


export interface PasskeyContainerProps {
  className?: string;
  style?: CSSProperties;
  id?: string;
  children?: ReactNode;
}

/** F02: children with slot="passkeys" always render above the others. */
export function PasskeyAuthMethods(props: PasskeyContainerProps): ReactElement {
  const ref = useElementEvents({});
  return h('passkey-auth-methods', { ref, class: props.className, style: props.style, id: props.id }, props.children);
}

/** F19: an "Other ways to sign in" group for your password form and other methods. */
export function PasskeyFallback(props: PasskeyContainerProps): ReactElement {
  const ref = useElementEvents({});
  return h('passkey-fallback', { ref, class: props.className, style: props.style, id: props.id }, props.children);
}

export interface PasskeyPromoProps extends CommonProps {
  /** Show a "Not now" button; the choice is remembered in this browser. */
  dismissible?: boolean;
  onCreated?: (passkey: PasskeySummary) => void;
  onDismissed?: () => void;
}

/** F01: promotion card, shown only while the user has no passkey. */
export function PasskeyPromo(props: PasskeyPromoProps): ReactElement {
  const ref = useElementEvents({
    'passkey-created': (e) => props.onCreated?.((e.detail as { passkey: PasskeySummary }).passkey),
    'passkey-promo-dismissed': () => props.onDismissed?.(),
  });
  // Boolean attributes: present ("") or absent, never the string "false".
  return h('passkey-promo', { ...useCommon(props), ref, dismissible: props.dismissible ? '' : undefined });
}

export interface PasskeyManagerProps extends CommonProps {
  onCreated?: (passkey: PasskeySummary) => void;
  onDeleted?: (passkey: PasskeySummary, wasLast: boolean) => void;
}

/** F08 / F23 / F24 / F28: the "Passkeys" settings section. */
export function PasskeyManager(props: PasskeyManagerProps): ReactElement {
  const ref = useElementEvents({
    'passkey-created': (e) => props.onCreated?.((e.detail as { passkey: PasskeySummary }).passkey),
    'passkey-deleted': (e) => {
      const d = e.detail as { passkey: PasskeySummary; wasLast: boolean };
      props.onDeleted?.(d.passkey, d.wasLast);
    },
  });
  return h('passkey-manager', { ...useCommon(props), ref });
}

/** HOOKS */

/**
 * Feature detection for conditional rendering incase a brwser doesn't support passkeys
 * Both values start as null which is also what the server renders so server and browser HTML match
 * live stops a late result from updating a component that has already unmounted
 */
export interface PasskeySupport {
  supported: boolean | null;
  autofill: boolean | null;
}

export function usePasskeySupport(): PasskeySupport {
  const [state, setState] = useState<PasskeySupport>({ supported: null, autofill: null });
  useEffect(() => {
    let live = true;
    void loadElements().then(async (m) => {
      const supported = m.isWebAuthnSupported();
      const autofill = supported ? await m.isConditionalMediationAvailable() : false;
      if (live) setState({ supported, autofill });
    });
    return () => {
      live = false;
    };
  }, []);
  return state;
}


export interface UsePasskeysResult {
  passkeys: PasskeySummary[];
  /** False means the server will refuse to delete the user's only passkey. */
  hasOtherSignInMethod: boolean;
  loading: boolean;
  /** User-facing message for the last failure, or null. Cancelling a prompt is not an error. */
  error: string | null;
  refresh: () => Promise<void>;
  /** Creates a passkey (with the reauth step if needed). Resolves null if cancelled or failed. */
  create: (options?: { name?: string; hint?: 'security-key' | 'client-device' | 'hybrid' }) => Promise<PasskeySummary | null>;
  /** Deletes a passkey (with the reauth step if needed). Resolves false if cancelled or refused. */
  remove: (id: string) => Promise<boolean>;
  /** Opens the passkey sign-in prompt. Resolves true once the server has created the session. */
  signIn: () => Promise<boolean>;
}

/**
 * Headless access to the same API the components use, for custom UI.
 * Stays in sync with <PasskeyManager> and <PasskeyPromo> on the same page.
 * Resolves the API path (option, then provider) and creates the state, initially loading.
 */
export function usePasskeys(options: { api?: string } = {}): UsePasskeysResult {
  const contextApi = useContext(ApiContext);
  const api = options.api ?? contextApi;
  const [state, setState] = useState<Pick<UsePasskeysResult, 'passkeys' | 'hasOtherSignInMethod' | 'loading' | 'error'>>({
    passkeys: [],
    hasOtherSignInMethod: false,
    loading: true,
    error: null,
  });

  /**
   * Fetches the list with the shared client. useCallback keeps the function identity stable unless api changes
   * Being signed out is normal (the hook may be used on the sign-in page), so NOT_SIGNED_IN empties the list without an error.
   * Other failures keep the last list and set a user-facing message via errorMessage
   */
  const refresh = useCallback(async () => {
    const m = await loadElements();
    try {
      const r = await m.getClient(api).list();
      setState({ passkeys: r.passkeys, hasOtherSignInMethod: r.hasOtherSignInMethod, loading: false, error: null });
    } catch (e) {
      // Signed out is a normal state (e.g. on the sign-in page), not an error.
      const signedOut = e instanceof m.PasskeyApiError && e.code === 'NOT_SIGNED_IN';
      setState((s) => ({
        passkeys: signedOut ? [] : s.passkeys,
        hasOtherSignInMethod: signedOut ? false : s.hasOtherSignInMethod,
        loading: false,
        error: signedOut ? null : m.errorMessage(e),
      }));
    }
  }, [api]);

  /**
   * Loads the list on mount and reloads whenever any component on the page creates or deletes a passkey or signs in
   * This is how the hook stays in sync with PasskeyManager and PasskeyPromo
   */
  useEffect(() => {
    void refresh();
    const onChange = () => void refresh();
    document.addEventListener('passkey-created', onChange);
    document.addEventListener('passkey-deleted', onChange);
    document.addEventListener('passkey-signin', onChange);
    return () => {
      document.removeEventListener('passkey-created', onChange);
      document.removeEventListener('passkey-deleted', onChange);
      document.removeEventListener('passkey-signin', onChange);
    };
  }, [refresh]);

  /** 
   * Shared wrapper for the actions: clears the error, runs the action with the client,
   * refreshes the list on success, and on failures stores the message and resolves null
   * -------------
   * errorMessage returns '' when the user just clsed the browser prompt; || null turns that into "no error"
   */
  const run = useCallback(
    async <T>(action: (client: ReturnType<ElementsModule['getClient']>) => Promise<T>): Promise<T | null> => {
      const m = await loadElements();
      setState((s) => ({ ...s, error: null }));
      try {
        const result = await action(m.getClient(api));
        await refresh();
        return result;
      } catch (e) {
        const message = m.errorMessage(e); // '' when the user closed a prompt
        setState((s) => ({ ...s, error: message || null }));
        return null;
      }
    },
    [api, refresh],
  );

  /**
   * Create and Remove go through withReauth, so the "Confirm it's you" dialog appears when the server asks for it
   * Remove and signIn convert the result to boolean: true for success, false for cancelled or refused
   */
  const create = useCallback<UsePasskeysResult['create']>(
    (opts) => run((c) => c.withReauth(() => c.register(opts))),
    [run],
  );
  const remove = useCallback<UsePasskeysResult['remove']>(
    async (id) => (await run((c) => c.withReauth(() => c.remove(id)))) !== null,
    [run],
  );
  const signIn = useCallback<UsePasskeysResult['signIn']>(
    async () => (await run((c) => c.signIn().then(() => true))) === true,
    [run],
  );

  return { ...state, refresh, create, remove, signIn };
}

/** Re-exports the summary types so apps don't need to install core just for types */
export type { PasskeySummary } from '@passkeyux/core';
