import { BASE_CSS, PASSKEY_ICON, PasskeyElement, errorMessage } from '../base.js';
import { STRINGS } from '../strings.js';
import { isWebAuthnSupported } from '../webauthn.js';

/**
 * <passkey-promo> (F01 Promotion)
 * Title, short description and a "Create a passkey" call to action. Hides
 * itself when the browser lacks WebAuthn or the user already has a passkey.
 *
 * Attributes: api, dismissible
 * Events: passkey-created { passkey }, passkey-promo-dismissed
 */
export class PasskeyPromo extends PasskeyElement {
  static override factors = ['F01'] as const;
  private onCreated = () => (this.hidden = true);

  /**
   * Starts hidden so it never flashes on screen for users who already have a passkey
   * Stays hidden if the browser can't do passkeys or the user dismissed it before
   * Renders, listens for passkeys created elsewhere on the page, then asks the server
   * and show itself only if the user has no passkeys. Errors keep it hidden
   */
  override connectedCallback() {
    super.connectedCallback();
    this.hidden = true;
    if (!isWebAuthnSupported() || this.wasDismissed()) return;
    this.render();
    document.addEventListener('passkey-created', this.onCreated);
    this.client
      .list()
      .then((r) => (this.hidden = r.passkeys.length > 0))
      .catch(() => (this.hidden = true));
  }

  /** Removes the listener when the element leaves the page, avoiding leaks */
  disconnectedCallback() {
    document.removeEventListener('passkey-created', this.onCreated);
  }


  private get storageKey() {
    return `pkux-promo-dismissed:${this.getAttribute('api') ?? ''}`;
  }

  private wasDismissed(): boolean {
    try {
      return this.hasAttribute('dismissible') && localStorage.getItem(this.storageKey) === '1';
    } catch {
      return false;
    }
  }

  /**
   * The F01 card: icon, title, description, a "Create a passkey" call to action and if
   * dismissible is set, "Not now". The card stacks vertically on phones
   */
  private render() {
    this.root.innerHTML = `
      <style>${BASE_CSS}
        .card { display: flex; gap: 1rem; align-items: flex-start; padding: 1rem 1.25rem; border: 1px solid var(--_border);
                border-radius: var(--_radius); background: color-mix(in srgb, var(--_accent) 6%, var(--_surface)); }
        .badge { color: var(--_accent); font-size: 1.6rem; line-height: 1; padding-top: 0.15rem; }
        h3 { margin: 0 0 0.25rem; font-size: 1.05rem; }
        p { margin: 0 0 0.75rem; line-height: 1.45; }
        .row { display: flex; gap: 0.5rem; flex-wrap: wrap; }
        @media (max-width: 480px) { .card { flex-direction: column; } }
      </style>
      <section class="card" part="card" aria-labelledby="t">
        <div class="badge">${PASSKEY_ICON}</div>
        <div>
          <h3 id="t" part="title">${STRINGS.promoTitle}</h3>
          <p class="muted" part="body">${STRINGS.promoBody}</p>
          <div class="row">
            <button class="primary" part="button primary" data-act="create" type="button">${STRINGS.createPasskey}</button>
            ${this.hasAttribute('dismissible') ? `<button type="button" part="button" data-act="dismiss">${STRINGS.notNow}</button>` : ''}
          </div>
          <p class="error" role="alert"></p>
        </div>
      </section>`;
    const err = this.root.querySelector('.error')!;
    this.root.querySelector<HTMLButtonElement>('[data-act="create"]')!.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget as HTMLButtonElement;
      btn.disabled = true;
      err.textContent = '';
      try {
        const passkey = await this.client.withReauth(() => this.client.register());
        this.hidden = true;
        this.emit('passkey-created', { passkey });
      } catch (e) {
        err.textContent = errorMessage(e);
      } finally {
        btn.disabled = false;
      }
    });
    this.root.querySelector('[data-act="dismiss"]')?.addEventListener('click', () => {
      try {
        localStorage.setItem(this.storageKey, '1');
      } catch {
        /* storage unavailable: dismiss for this page view only */
      }
      this.hidden = true;
      this.emit('passkey-promo-dismissed');
    });
  }
}
