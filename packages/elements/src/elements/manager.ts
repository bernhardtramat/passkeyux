import type { PasskeyListResponse, PasskeySummary } from '@passkeyux/core';
import { BASE_CSS, PASSKEY_ICON, PasskeyElement, errorMessage, escapeHtml } from '../base.js';
import { PasskeyApiError } from '../client.js';
import { STRINGS } from '../strings.js';
import { isWebAuthnSupported } from '../webauthn.js';

/**
 * <passkey-manager>
 *   F08 Settings-Setup      "Create a passkey" from account settings
 *   F23 Management-UI       a "Passkeys" section with one card per passkey
 *   F24 Delete-Option       delete on every card
 *   F28 Deletion-Confirmation  confirm dialog + last-passkey warning/guard
 *   (F13 / F26 step-up is enforced by the server and handled by the client)
 *
 * Attributes: api
 * Events: passkey-created { passkey }, passkey-deleted { passkey, wasLast }
 */
export class PasskeyManager extends PasskeyElement {
  static override factors = ['F08', 'F23', 'F24', 'F28'] as const;
  /** Holds the last list from the server */
  private data: PasskeyListResponse | null = null;
  /** Refreshes when another component creates a passkeys; it ignores its own event to avoid a double refresh */
  private onExternalCreate = (e: Event) => {
    if (e.target !== this) void this.refresh();
  };


  override connectedCallback() {
    super.connectedCallback();
    this.renderShell();
    document.addEventListener('passkey-created', this.onExternalCreate);
    void this.refresh();
  }

  disconnectedCallback() {
    document.removeEventListener('passkey-created', this.onExternalCreate);
  }

  async refresh() {
    try {
      this.data = await this.client.list();
      this.renderList();
    } catch (e) {
      this.setError(errorMessage(e));
    }
  }

  private $(sel: string) {
    return this.root.querySelector(sel) as HTMLElement;
  }

  private setError(msg: string) {
    this.$('.error').textContent = msg;
  }

  private renderShell() {
    this.root.innerHTML = `
      <style>${BASE_CSS}
        section { border: 1px solid var(--_border); border-radius: var(--_radius); padding: 1.25rem; background: var(--_surface); }
        header { display: flex; justify-content: space-between; gap: 1rem; align-items: flex-start; flex-wrap: wrap; }
        h2 { margin: 0 0 0.25rem; font-size: 1.2rem; display: flex; gap: 0.5rem; align-items: center; }
        header p { margin: 0; max-width: 40rem; line-height: 1.45; }
        ul { list-style: none; padding: 0; margin: 1rem 0 0; display: grid; gap: 0.75rem; }
        li { display: flex; gap: 0.75rem; align-items: center; border: 1px solid var(--_border); border-radius: calc(var(--_radius) - 2px); padding: 0.75rem 1rem; }
        li .icon { color: var(--_accent); width: 1.6rem; height: 1.6rem; }
        .meta { flex: 1; min-width: 0; }
        .name { font-weight: 600; overflow-wrap: anywhere; }
        .sub { font-size: 0.85rem; }
        .tag { display: inline-block; font-size: 0.75rem; padding: 0.05rem 0.45rem; border-radius: 999px; border: 1px solid var(--_border); margin-left: 0.4rem; vertical-align: middle; font-weight: 500; }
        .empty { margin: 1rem 0 0; }
        @media (max-width: 480px) { li { flex-wrap: wrap; } li button { width: 100%; } }
      </style>
      <section part="section" aria-labelledby="pkux-title">
        <header>
          <div>
            <h2 id="pkux-title" part="title">${PASSKEY_ICON}${STRINGS.managerTitle}</h2>
            <p class="muted">${STRINGS.managerBody}</p>
          </div>
          <button class="primary" part="button primary" data-act="create" type="button">${STRINGS.createPasskey}</button>
        </header>
        <div class="list" aria-live="polite"></div>
        <p class="error" role="alert"></p>
      </section>
      <dialog part="dialog" aria-labelledby="dlg-t"></dialog>`;
    /** In browsers without WebAuthn the button is disabled with a tooltip explaining why */  
    const create = this.$('[data-act="create"]') as HTMLButtonElement;
    if (!isWebAuthnSupported()) {
      create.disabled = true;
      create.title = STRINGS.errors.unsupported;
    }
    create.addEventListener('click', () => this.create(create));
  }

  /** Create works like the promo, then redraws the list */
  private async create(btn: HTMLButtonElement) {
    btn.disabled = true;
    this.setError('');
    try {
      const passkey = await this.client.withReauth(() => this.client.register());
      this.emit('passkey-created', { passkey });
      await this.refresh();
    } catch (e) {
      this.setError(errorMessage(e));
    } finally {
      btn.disabled = false;
    }
  }

  private renderList() {
    const list = this.$('.list');
    const items = this.data?.passkeys ?? [];
    if (items.length === 0) {
      list.innerHTML = `<p class="empty muted">${STRINGS.managerEmpty}</p>`;
      return;
    }
    const fmt = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    list.innerHTML = `<ul>${items
      .map(
        (p, i) => `
        <li part="card" data-id="${escapeHtml(p.id)}">
          ${PASSKEY_ICON}
          <div class="meta">
            <div class="name">${escapeHtml(p.name)}<span class="tag">${p.backedUp ? STRINGS.synced : STRINGS.deviceBound}</span></div>
            <div class="sub muted">${STRINGS.created} ${fmt(p.createdAt)} · ${p.lastUsedAt ? `${STRINGS.lastUsed} ${fmt(p.lastUsedAt)}` : STRINGS.neverUsed}</div>
          </div>
          <button class="danger" part="button danger" type="button" data-idx="${i}" aria-label="${STRINGS.delete} ${escapeHtml(p.name)}">${STRINGS.delete}</button>
        </li>`,
      )
      .join('')}</ul>`;
    list.querySelectorAll<HTMLButtonElement>('button[data-idx]').forEach((b) =>
      b.addEventListener('click', () => this.confirmDelete(items[Number(b.dataset.idx)]!)),
    );
  }

  /** F28: confirmation, with a warning or a hard guard for the last passkey. */
  private confirmDelete(p: PasskeySummary) {
    const isLast = (this.data?.passkeys.length ?? 0) === 1;
    const guarded = isLast && !this.data?.hasOtherSignInMethod;
    const dlg = this.$('dialog') as HTMLDialogElement;
    dlg.innerHTML = guarded
      ? `<h2 id="dlg-t">${STRINGS.lastGuardTitle}</h2>
         <p>${STRINGS.lastGuardBody}</p>
         <div class="actions">
           <button type="button" data-act="close">${STRINGS.close}</button>
           <button type="button" class="primary" data-act="create-instead">${STRINGS.createPasskey}</button>
         </div>`
      : `<h2 id="dlg-t">${STRINGS.deleteTitle}</h2>
         <p>${escapeHtml(STRINGS.deleteBody(p.name))}</p>
         ${isLast ? `<p class="warning">${STRINGS.deleteLastWarning}</p>` : ''}
         <p class="error" role="alert"></p>
         <div class="actions">
           <button type="button" data-act="close">${STRINGS.cancel}</button>
           <button type="button" class="danger solid" data-act="confirm">${STRINGS.delete}</button>
         </div>`;
    dlg.querySelector('[data-act="close"]')!.addEventListener('click', () => dlg.close());
    dlg.querySelector('[data-act="create-instead"]')?.addEventListener('click', () => {
      dlg.close();
      void this.create(this.$('[data-act="create"]') as HTMLButtonElement);
    });
    const confirm = dlg.querySelector<HTMLButtonElement>('[data-act="confirm"]');
    confirm?.addEventListener('click', async () => {
      confirm.disabled = true;
      const err = dlg.querySelector('.error')!;
      err.textContent = '';
      try {
        const { wasLast } = await this.client.withReauth(() => this.client.remove(p.id));
        dlg.close();
        this.emit('passkey-deleted', { passkey: p, wasLast });
        await this.refresh();
      } catch (e) {
        if (e instanceof PasskeyApiError && e.code === 'LAST_PASSKEY') {
          if (this.data) this.data.hasOtherSignInMethod = false;
          dlg.close();
          this.confirmDelete(p);
          return;
        }
        err.textContent = errorMessage(e);
      } finally {
        confirm.disabled = false;
      }
    });
    dlg.showModal();
  }
}
