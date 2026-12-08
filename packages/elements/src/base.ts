import { DEFAULT_API_BASE, FACTOR_ATTRIBUTE, type FactorId } from '@passkeyux/core';
import { getClient, PasskeyApiError, ReauthCancelledError, type PasskeyClient } from './client.js';
import { STRINGS } from './strings.js';
import { isUserCancellation } from './webauthn.js';

/** Re-export the style helpers so components import  everything shared from one place */
export { BASE_CSS, PASSKEY_ICON, escapeHtml } from './styles.js';

/**
 * The shared base class for all components (except the reauth dialog)
 * It holds the plumbing every component needs, so each component only has to write its own UI and behaviour
 */
export abstract class PasskeyElement extends HTMLElement {
  /** 
   * Each compoent class lists the factors it implements 
   * 
   */
  static factors: readonly FactorId[] = [];
  /** 
   * By default it rensers into a shadow root which isolates its markup and CSS from the page 
   * The username field passes false and renders into the page itself because autofill and form submission need a normal input
   */
  protected readonly root: ShadowRoot | HTMLElement;

  constructor(useShadow = true) {
    super();
    this.root = useShadow ? this.attachShadow({ mode: 'open' }) : this;
  }

  /** The shared API client for this element's API attribute (default: /passkeys) so no component build its own */
  get client(): PasskeyClient {
    return getClient(this.getAttribute('api') || DEFAULT_API_BASE);
  }

  /** 
   * Runs when the element is added to the page 
   * It writes data-passkey-factors="F23 F24 ..." so audits can find it
   */
  connectedCallback() {
    const factors = (this.constructor as typeof PasskeyElement).factors;
    if (factors.length) this.setAttribute(FACTOR_ATTRIBUTE, factors.join(' '));
  }

  /**
   * Fires an event such as passkey-created
   * bubbles: lets it reach the document
   * composed: lets it cross the shadow-DOM boundary so pages and the React/Vue wwrappers can listen to it
   */
  protected emit<T>(name: string, detail?: T) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }
}

/**
 * Turns any error into text for the user, or an empty string when nothing should be shown (the user cancelled)
 * InvalidStateError is what the browser throws when excludeCredentials matched
 * Server errors show the server's message or a fixed fallback, anything unexpected shows the generix message, never a raw technical error
 */
export function errorMessage(err: unknown): string {
  if (isUserCancellation(err) || err instanceof ReauthCancelledError) return '';
  if (err instanceof DOMException && err.name === 'InvalidStateError') return STRINGS.errors.alreadyRegistered;
  if (err instanceof PasskeyApiError) {
    switch (err.code) {
      case 'VERIFICATION_FAILED':
        return err.message || STRINGS.errors.verification;
      case 'CEREMONY_EXPIRED':
        return STRINGS.errors.expired;
      case 'ALREADY_REGISTERED':
        return STRINGS.errors.alreadyRegistered;
      default:
        return err.message || STRINGS.errors.generic;
    }
  }
  return STRINGS.errors.generic;
}
