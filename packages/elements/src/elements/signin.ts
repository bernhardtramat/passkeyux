import { BASE_CSS, PASSKEY_ICON, PasskeyElement, errorMessage } from '../base.js';
import { STRINGS } from '../strings.js';
import { abortConditional, CEREMONY_IDLE_EVENT, isConditionalMediationAvailable, isUserCancellation, isWebAuthnSupported } from '../webauthn.js';

/**
 * Shared by both components: announce passkey-signin, then follow the redirect attribute
 * The redirect is resolved against the current page and followed only if it stays on the same site
 * This prevents an open-redirect bug where redirect="https://eveil.example could bounce to a phishing page"
 */
function afterSignIn(el: PasskeyElement & { emitSignIn(): void }) {
  el.emitSignIn();
  const to = el.getAttribute('redirect');
  if (to) {
    // Same-origin relative paths only, to avoid open redirects.
    const url = new URL(to, location.href);
    if (url.origin === location.origin) location.assign(url.href);
  }
}

/**
 * <passkey-signin-button> (F17 Sign-In-UI)
 * Attributes: api, redirect
 * Events: passkey-signin
 */
export class PasskeySignInButton extends PasskeyElement {
  static override factors = ['F17'] as const;

  emitSignIn() {
    this.emit('passkey-signin');
  }

  override connectedCallback() {
    super.connectedCallback();
    this.root.innerHTML = `
      <style>${BASE_CSS} button { width: 100%; }</style>
      <button class="primary" part="button primary" type="button">${PASSKEY_ICON}${STRINGS.signIn}</button>
      <p class="error" role="alert"></p>`;
    const btn = this.root.querySelector('button')!;
    const err = this.root.querySelector('.error')!;
    if (!isWebAuthnSupported()) {
      this.hidden = true;
      return;
    }
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      err.textContent = '';
      try {
        await this.client.signIn();
        afterSignIn(this);
      } catch (e) {
        err.textContent = errorMessage(e);
      } finally {
        btn.disabled = false;
      }
    });
  }
}

/**
 * <passkey-username-field> (F18 Autofill-Feature)
 * Wraps (or creates) the identifier <input> in light DOM so it keeps working
 * with forms and password managers, adds autocomplete="username webauthn",
 * and keeps a conditional-mediation request pending so the browser can offer
 * passkeys in autofill.
 *
 *   <passkey-username-field redirect="/account">
 *     <input name="email" type="email">
 *   </passkey-username-field>
 *
 * Attributes: api, redirect, name (when the input is created for you)
 * Reflects: data-conditional = "listening" | "unavailable"
 * Events: passkey-signin
 */
export class PasskeyUsernameField extends PasskeyElement {
  static override factors = ['F18'] as const;
  /** Active is true while the element is on the page */
  private active = false;
  /** onIdle restarts autofill listening after a modal ceremony ends */
  private onIdle = () => {
    if (this.active) void this.listen();
  };

  /** The input stays on in the page so it belongs to the surrounding form */
  constructor() {
    super(false);
  }

  emitSignIn() {
    this.emit('passkey-signin');
  }

  /** The page put inside the element, or creates one if there isn't one */
  get input(): HTMLInputElement {
    let input = this.querySelector('input');
    if (!input) {
      input = document.createElement('input');
      input.type = 'text';
      input.name = this.getAttribute('name') ?? 'username';
      input.setAttribute('aria-label', 'Username or email');
      this.appendChild(input);
    }
    return input;
  }

  /**
   * Rewrites the input's autocomplete so it ends in webauthn (the token browsers required for passkey autofill)
   * Keeps any existing tokens such as email and ensures an identifier token is present
   */
  override connectedCallback() {
    super.connectedCallback();
    const input = this.input;
    const tokens = (input.getAttribute('autocomplete') ?? 'username').split(/\s+/).filter((t) => t && t !== 'webauthn');
    if (!tokens.includes('username') && !tokens.includes('email')) tokens.push('username');
    input.setAttribute('autocomplete', [...tokens, 'webauthn'].join(' '));
    this.active = true;
    window.addEventListener(CEREMONY_IDLE_EVENT, this.onIdle);
    void this.listen();
  }

  /**
   * On removal (for example a single-page app navigating away) stops listening and cancels the pending autofill request so 
   * it can't block a later WebAuthn call
   */
  disconnectedCallback() {
    this.active = false;
    window.removeEventListener(CEREMONY_IDLE_EVENT, this.onIdle);
    abortConditional();
  }

  /**
   * If the browser can't do autofill, records data-conditional="unavailable" and leaves a plain username field
   * Otherwise sets listening
   */
  private async listen() {
    if (!isWebAuthnSupported() || !(await isConditionalMediationAvailable())) {
      this.dataset.conditional = 'unavailable';
      return;
    }
    this.dataset.conditional = 'listening';
    /**
     * Starts a conditional sign-in
     * The promise only resolves when the user picks a passkey from the autofill menu then signs in and redirects
     * If it was aborted, it returns quietly; the idle event will restart it
     * On a real failure, it fires passkey-error for the page to display
     */
    try {
      await this.client.signIn({ conditional: true });
      this.active = false;
      afterSignIn(this);
    } catch (e) {
      if (isUserCancellation(e)) return; // superseded by a modal request or aborted; resumes on idle
      this.dataset.conditional = 'error';
      this.emit('passkey-error', { message: errorMessage(e) });
      // Start a fresh conditional request so the user can pick another passkey.
      if (this.active) setTimeout(() => this.active && void this.listen(), 0);
    }
  }
}
