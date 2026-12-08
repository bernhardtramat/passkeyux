/** 
 * Imports every component class and re-exports then alongside the client 
 * audit, strings and feature checks so appc can import anything from one place
 * The factor registry is re-exported because esbuild inlines core into the bundle
 * ---------------
 * isUserCancellation and errorMessage were added to the exports for the React and Vue packages
 */
import { PasskeyPromo } from './elements/promo.js';
import { PasskeyManager } from './elements/manager.js';
import { PasskeySignInButton, PasskeyUsernameField } from './elements/signin.js';
import { PasskeyAuthMethods, PasskeyFallback } from './elements/layout.js';
import { PasskeyReauthDialog } from './elements/reauth-dialog.js';

export { PasskeyPromo, PasskeyManager, PasskeySignInButton, PasskeyUsernameField, PasskeyAuthMethods, PasskeyFallback, PasskeyReauthDialog };
export { PasskeyClient, PasskeyApiError, ReauthCancelledError, getClient, setReauthHandler } from './client.js';
export { auditFactors, type FactorAudit } from './audit.js';
export { STRINGS } from './strings.js';
export { isWebAuthnSupported, isConditionalMediationAvailable, isUserCancellation } from './webauthn.js';
export { errorMessage } from './base.js';
export { FACTORS, MVP_FACTORS, type Factor, type FactorId } from '@passkeyux/core';


const TAGS: [string, CustomElementConstructor][] = [
  ['passkey-promo', PasskeyPromo],
  ['passkey-manager', PasskeyManager],
  ['passkey-signin-button', PasskeySignInButton],
  ['passkey-username-field', PasskeyUsernameField],
  ['passkey-auth-methods', PasskeyAuthMethods],
  ['passkey-fallback', PasskeyFallback],
  ['passkey-reauth-dialog', PasskeyReauthDialog],
];

/** Registers all elements. Called automatically on import; safe to call twice. */
export function defineAll() {
  for (const [tag, ctor] of TAGS) if (!customElements.get(tag)) customElements.define(tag, ctor);
}

if (typeof customElements !== 'undefined') defineAll();
