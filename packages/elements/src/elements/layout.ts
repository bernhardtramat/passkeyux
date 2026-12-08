import { BASE_CSS, PasskeyElement } from '../base.js';
import { STRINGS } from '../strings.js';

/**
 * <passkey-auth-methods> (F02 Priority)
 * Renders children with slot="passkeys" before everything else, whatever their
 * order in the markup, so passkeys always sit above passwords and other methods.
 *
 *   <passkey-auth-methods>
 *     <section>Password ...</section>
 *     <passkey-manager slot="passkeys"></passkey-manager>
 *   </passkey-auth-methods>
 */
export class PasskeyAuthMethods extends PasskeyElement {
  static override factors = ['F02'] as const;
  override connectedCallback() {
    super.connectedCallback();
    if (this.root.childNodes.length) return;
    this.root.innerHTML = `
      <style>${BASE_CSS} :host { display: grid; gap: var(--pkux-gap, 1.25rem); }</style>
      <slot name="passkeys"></slot>
      <slot></slot>`;
  }
}

/**
 * <passkey-fallback> (F19 Fallback-Authentication)
 * A labelled region for other sign-in methods (password form, social login,
 * email link) shown below the passkey options.
 */
export class PasskeyFallback extends PasskeyElement {
  static override factors = ['F19'] as const;
  override connectedCallback() {
    super.connectedCallback();
    if (this.root.childNodes.length) return;
    this.root.innerHTML = `
      <style>${BASE_CSS}
        .sep { display: flex; align-items: center; gap: 0.75rem; margin: 1rem 0; font-size: 0.85rem; }
        .sep::before, .sep::after { content: ""; flex: 1; border-top: 1px solid var(--_border); }
      </style>
      <div role="group" aria-labelledby="h">
        <div class="sep muted" id="h" part="heading">${STRINGS.fallbackHeading}</div>
        <slot></slot>
      </div>`;
  }
}
