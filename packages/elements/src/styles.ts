/**
 * Theming: override these custom properties on the element or any ancestor.
 * Layout, ordering and copy are fixed on purpose (consistency across sites).
 */

export const BASE_CSS = /* css */ `
:host {
  --_accent: var(--pkux-accent, #1a5fd0);
  --_accent-text: var(--pkux-accent-text, #ffffff);
  --_text: var(--pkux-text, #1b1f24);
  --_muted: var(--pkux-muted, #5b6470);
  --_surface: var(--pkux-surface, #ffffff);
  --_border: var(--pkux-border, #d5dae1);
  --_danger: var(--pkux-danger, #b42318);
  --_radius: var(--pkux-radius, 10px);
  font-family: var(--pkux-font, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  color: var(--_text);
  display: block;
}
:host([hidden]) { display: none !important; }
* { box-sizing: border-box; }
button {
  font: inherit; font-size: 0.95rem; font-weight: 600;
  border-radius: calc(var(--_radius) - 2px); padding: 0.6rem 1rem; cursor: pointer;
  border: 1px solid var(--_border); background: var(--_surface); color: var(--_text);
  display: inline-flex; align-items: center; justify-content: center; gap: 0.5rem; min-height: 44px;
}
button.primary { background: var(--_accent); border-color: var(--_accent); color: var(--_accent-text); }
button.danger { color: var(--_danger); }
button.danger.solid { background: var(--_danger); border-color: var(--_danger); color: #fff; }
button:focus-visible, input:focus-visible { outline: 3px solid color-mix(in srgb, var(--_accent) 45%, transparent); outline-offset: 2px; }
button[disabled] { opacity: 0.6; cursor: progress; }
.error { color: var(--_danger); font-size: 0.875rem; margin: 0.5rem 0 0; }
.error:empty { display: none; }
.muted { color: var(--_muted); }
svg.icon { width: 1.25em; height: 1.25em; flex: none; }
dialog {
  border: 1px solid var(--_border); border-radius: var(--_radius); padding: 1.25rem; max-width: min(28rem, calc(100vw - 2rem));
  color: var(--_text); background: var(--_surface); box-shadow: 0 10px 40px rgb(0 0 0 / 0.2);
}
dialog::backdrop { background: rgb(0 0 0 / 0.4); }
dialog h2 { margin: 0 0 0.5rem; font-size: 1.15rem; }
dialog p { margin: 0 0 0.75rem; line-height: 1.45; }
.actions { display: flex; gap: 0.5rem; justify-content: flex-end; flex-wrap: wrap; margin-top: 1rem; }
.warning { background: color-mix(in srgb, var(--_danger) 8%, transparent); border-left: 3px solid var(--_danger); padding: 0.5rem 0.75rem; border-radius: 4px; }
`;

export const PASSKEY_ICON = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="4"/><path d="M4 21v-2a4 4 0 0 1 4-4h2"/><circle cx="17.5" cy="13.5" r="2.5"/><path d="M17.5 16v5l1.5-1.2M17.5 18.5l1.5-1"/></svg>`;

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
