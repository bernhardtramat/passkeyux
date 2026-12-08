/**
 * An AAGUID is a 16-byte id identifying the authenticator model.
 * The server uses it to give new passkeys a readable name
 */
export const KNOWN_AAGUIDS: Readonly<Record<string, string>> = {
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
  'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome on Mac',
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'iCloud Keychain',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
  '531126d6-e717-415c-9320-3d9aa6981239': 'Dashlane',
  '53414d53-554e-4700-0000-000000000000': 'Samsung Pass',
};

/** The all-zero value many authenticators send when they don't identify thenselves */
export const ZERO_AAGUID = '00000000-0000-0000-0000-000000000000';

/** 
 * Formats the 16 raw bytes into lowercase hex
 * Each byte is padded to two digits
 * Then inserts dashes in the standard 8-4-4-4-12 standard UUID layout
 */
export function formatAaguid(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Return the default name for the passkey added based on it AAGUID and transports */
export function defaultPasskeyName(
  aaguid: string,
  transports: readonly string[] = [],
  extra: Readonly<Record<string, string>> = {},
): string {
  const known = extra[aaguid] ?? KNOWN_AAGUIDS[aaguid];
  if (known) return known;
  const roaming = transports.some((t) => t === 'usb' || t === 'nfc' || t === 'ble');
  if (roaming && !transports.includes('internal') && !transports.includes('hybrid')) return 'Security key';
  return 'Passkey';
}
