/** 
 * base64url helpers that work in browsers and Node >= 16 (both expose btoa/atob). 
 * WebAuthn deals in raw bytes but JSON cant carry bytes so the protocol uses base64url encoding
 */
export function toBase64Url(input: ArrayBuffer | ArrayBufferView): string {
  /**
   * Accepts a raw ArrayBuffer or a view over one (a Uint8Array, a Node Buffer)
   * For a view, it build a Uint8Array over exactly the view's slice.
   * Using input.buffer alone would be a bug: a NodeBuffer often sits inside a larger shared pool
   * and the whole pool would be encoded.
   */
  const bytes =
    input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  /**
   * Turn each byte into a one-character "binary string", because btoa only accepts strings
   * btoa produces standard base64; the three replace class convert it to base64url by replacing + with -, / with _, and removing trailing = padding.
   * bytes[i]!: the ! tells TypeScript the value exists. It's needed because of noUncheckedIndexedAccess
   */
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Rejects anythong outside the base64url alphabet. This matters on the server so attacker-supplied strings can fail clearly
 * Reverses the alphabet swap and re-adds = padding up to a multiple of 4
 * atob decodes to a binary string
 */
export function fromBase64Url(input: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(input)) throw new TypeError('Invalid base64url string');
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Converts a JavaScript string to its UTF-8 bytes
 * A small convinience for hashing text such as the RP ID
 */
export function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}
