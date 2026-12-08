import { FACTOR_ATTRIBUTE, type ReauthMethod } from '@passkeyux/core';
/** Imports PasskeyClient as a type only, so there is no runtime import of client.ts */
import type { PasskeyClient } from '../client.js';
import { BASE_CSS, PASSKEY_ICON } from '../styles.js';
import { STRINGS } from '../strings.js';
import { isUserCancellation } from '../webauthn.js';

/**
 * <passkey-reauth-dialog>: step-up verification shown when the server answers
 * REAUTH_REQUIRED before adding (F13) or deleting (F26) a passkey.
 * Normally opened for you by PasskeyClient.withReauth().
 * Extends HTMLElement directly to avoid the import cycle
 */
export class PasskeyReauthDialog extends HTMLElement {
  /**
   * resolve will hold the function that settles the promise open returns
   * dialog! is assigned during open
   * open decides which options to show from what the server allowed
   */
  private resolve?: (ok: boolean) => void;
  private dialog!: HTMLDialogElement;

  open(client: PasskeyClient, methods: ReauthMethod[]): Promise<boolean> {
    this.setAttribute(FACTOR_ATTRIBUTE, 'F13 F26');
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    const usePasskey = methods.includes('passkey');
    const usePassword = methods.includes('password');
    root.innerHTML = `
      <style>${BASE_CSS}
        form { display: grid; gap: 0.5rem; margin-top: 0.5rem; }
        label { font-size: 0.875rem; font-weight: 600; }
        input { font: inherit; padding: 0.55rem 0.7rem; border: 1px solid var(--_border); border-radius: 6px; min-height: 44px; }
        .or { text-align: center; color: var(--_muted); font-size: 0.85rem; margin: 0.75rem 0 0.25rem; }
        .stack { display: grid; gap: 0.5rem; }
      </style>
      <dialog aria-labelledby="t" aria-describedby="d">
        <h2 id="t">${STRINGS.reauthTitle}</h2>
        <p id="d" class="muted">${STRINGS.reauthBody}</p>
        <div class="stack">
          ${usePasskey ? `<button class="primary" part="button primary" data-act="passkey" type="button">${PASSKEY_ICON}${STRINGS.reauthPasskey}</button>` : ''}
          ${usePasskey && usePassword ? `<div class="or">${STRINGS.reauthOr}</div>` : ''}
          ${usePassword ? `<form data-act="password">
              <label for="pw">${STRINGS.reauthPassword}</label>
              <input id="pw" type="password" autocomplete="current-password" required>
              <button type="submit" ${usePasskey ? '' : 'class="primary"'}>${STRINGS.reauthConfirm}</button>
            </form>` : ''}
        </div>
        <p class="error" role="alert"></p>
        <div class="actions"><button type="button" data-act="cancel">${STRINGS.cancel}</button></div>
      </dialog>`;
    this.dialog = root.querySelector('dialog')!;
    const err = root.querySelector('.error')!;
    const fail = (e: unknown) => {
      if (isUserCancellation(e)) return;
      err.textContent = e instanceof Error && e.name === 'PasskeyApiError' ? e.message : STRINGS.errors.generic;
    };
    /**
     * Shared wrapper for both confirmation methods: 
     * Clear the error, disable the button while working, and on success clos the dialog with true
     * Errors keep the dialog open so the user can retry
     */
    const busy = async (btn: HTMLButtonElement | null, fn: () => Promise<void>) => {
      err.textContent = '';
      if (btn) btn.disabled = true;
      try {
        await fn();
        this.finish(true);
      } catch (e) {
        fail(e);
      } finally {
        if (btn) btn.disabled = false;
      }
    };

    /** The passkey button runs the passkey reauth ceremony */
    root.querySelector<HTMLButtonElement>('[data-act="passkey"]')?.addEventListener('click', (ev) =>
      busy(ev.currentTarget as HTMLButtonElement, () => client.reauthWithPasskey()),
    );
    /** The passwrod form intercepts submission, sends the password, and clears the field afterwards */
    root.querySelector<HTMLFormElement>('form[data-act="password"]')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const input = root.querySelector<HTMLInputElement>('#pw')!;
      void busy(root.querySelector('form button'), async () => {
        await client.reauthWithPassword(input.value);
        input.value = '';
      });
    });
    /** Cancel button and the Escape key both resolves false */
    root.querySelector('[data-act="cancel"]')!.addEventListener('click', () => this.finish(false));
    this.dialog.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      this.finish(false);
    });
    /** Returns a promise and opens the dialog as modal */
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.dialog.showModal();
    });
  }
  /** Closes the dialog, settles the promise once, and removes the element from the page */
  private finish(ok: boolean) {
    this.dialog.close();
    this.resolve?.(ok);
    this.resolve = undefined;
    this.remove();
  }
}

/** 
 * Registers the element if needed, creates a fresh one at the end of body and opens it
 * client.withReauth awaits its result
 */
export function openReauthDialog(client: PasskeyClient, methods: ReauthMethod[]): Promise<boolean> {
  if (!customElements.get('passkey-reauth-dialog')) customElements.define('passkey-reauth-dialog', PasskeyReauthDialog);
  const el = document.createElement('passkey-reauth-dialog') as PasskeyReauthDialog;
  document.body.appendChild(el);
  return el.open(client, methods);
}
