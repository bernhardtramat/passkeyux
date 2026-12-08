/**
 * The 28-factor comparison framework from
 * Ramat, Kartchner, Clark & Seamons, "Passkeys in the Wild: A Systematic Study
 * of FIDO2 User Experience Consistency Across Websites", SOUPS 2026.
 *
 * Pattern types follow the paper:
 *   RP = FIDO required pattern, OP = FIDO optional pattern,
 *   SP = FIDO security-key pattern, AP = additional pattern (open/axial coding).
 */

/** 
 * A union of the 28 exact factor stings 
 * typescript rejects a typo like 'F29;
 */
export type FactorId =
  | 'F01' | 'F02' | 'F03' | 'F04' | 'F05' | 'F06' | 'F07'
  | 'F08' | 'F09' | 'F10' | 'F11' | 'F12' | 'F13' | 'F14'
  | 'F15' | 'F16' | 'F17' | 'F18' | 'F19' | 'F20' | 'F21'
  | 'F22' | 'F23' | 'F24' | 'F25' | 'F26' | 'F27' | 'F28';

/** The four stages of the user journey. */
export type JourneyStage = 'discovery' | 'setup' | 'usage' | 'deletion';
/** The design pattern labels */
export type PatternType = 'RP' | 'OP' | 'SP' | 'AP';
/** Where a factor is realised: a UI component, a server policy, or both. */
export type FactorLayer = 'ui' | 'server' | 'ui+server' | 'config';
/** The shape of one factor record */
export interface Factor {
  id: FactorId;
  name: string;
  stage: JourneyStage;
  pattern: PatternType;
  layer: FactorLayer;
  summary: string;
}

export const FACTORS: readonly Factor[] = [
  // Discovery
  { id: 'F01', name: 'Promotion', stage: 'discovery', pattern: 'RP', layer: 'ui', summary: 'Clearly promote passkey support with a title, short description and an "Add passkey" call to action.' },
  { id: 'F02', name: 'Priority', stage: 'discovery', pattern: 'RP', layer: 'ui', summary: 'Place the passkey UI above passwords and other authentication options.' },
  { id: 'F03', name: 'HSK-Awareness', stage: 'discovery', pattern: 'SP', layer: 'ui', summary: 'Inform users that hardware security keys are valid passkey authenticators.' },
  { id: 'F04', name: 'Educational-Resources', stage: 'discovery', pattern: 'AP', layer: 'ui', summary: 'Offer detailed passkey information in place (e.g. a "learn more" link).' },
  { id: 'F05', name: 'Naming-Conventions', stage: 'discovery', pattern: 'AP', layer: 'ui', summary: 'Label the interface "Passkey(s)" with approved FIDO icons.' },
  // Setup
  { id: 'F06', name: 'Registration-Setup', stage: 'setup', pattern: 'OP', layer: 'ui+server', summary: 'Encourage passkey creation at account registration.' },
  { id: 'F07', name: 'OTP-Setup', stage: 'setup', pattern: 'OP', layer: 'ui', summary: 'Offer passkeys right after password + SMS OTP sign-in.' },
  { id: 'F08', name: 'Settings-Setup', stage: 'setup', pattern: 'RP', layer: 'ui+server', summary: 'Allow adding passkeys from account settings.' },
  { id: 'F09', name: 'HSK-Setup', stage: 'setup', pattern: 'SP', layer: 'ui+server', summary: 'Allow adding passkeys on hardware security keys.' },
  { id: 'F10', name: 'Cross-Device-Setup', stage: 'setup', pattern: 'OP', layer: 'config', summary: 'Allow creating a passkey from another device (hybrid).' },
  { id: 'F11', name: 'Recovery-Setup', stage: 'setup', pattern: 'OP', layer: 'ui+server', summary: 'Offer passkey creation during account recovery.' },
  { id: 'F12', name: 'Multicreation', stage: 'setup', pattern: 'OP', layer: 'ui+server', summary: 'Allow multiple passkeys of different types per account.' },
  { id: 'F13', name: 'Setup-Authentication', stage: 'setup', pattern: 'AP', layer: 'ui+server', summary: 'Require fresh identity verification before adding a passkey.' },
  { id: 'F14', name: 'Setup-Notification', stage: 'setup', pattern: 'OP', layer: 'server', summary: 'Notify the user out-of-band when a passkey is added.' },
  { id: 'F15', name: 'Update-Option', stage: 'setup', pattern: 'AP', layer: 'ui+server', summary: 'Let users rename / customise their passkeys.' },
  { id: 'F16', name: 'Update-Notification', stage: 'setup', pattern: 'OP', layer: 'server', summary: 'Notify the user out-of-band when a passkey is updated.' },
  // Usage
  { id: 'F17', name: 'Sign-In-UI', stage: 'usage', pattern: 'RP', layer: 'ui+server', summary: 'Provide a dedicated "Sign in with a passkey" button.' },
  { id: 'F18', name: 'Autofill-Feature', stage: 'usage', pattern: 'RP', layer: 'ui+server', summary: 'Suggest passkeys via autofill in the identifier field (conditional mediation).' },
  { id: 'F19', name: 'Fallback-Authentication', stage: 'usage', pattern: 'RP', layer: 'ui', summary: 'Provide fallback sign-in methods beyond passkeys.' },
  { id: 'F20', name: 'Cross-Device-Usage', stage: 'usage', pattern: 'OP', layer: 'config', summary: 'Accept passkeys from other devices (hybrid).' },
  { id: 'F21', name: 'HSK-Usage', stage: 'usage', pattern: 'SP', layer: 'config', summary: 'Accept passkeys on hardware security keys at sign-in.' },
  { id: 'F22', name: 'Mobile-App-Usage', stage: 'usage', pattern: 'OP', layer: 'config', summary: 'The same passkey works in the website and the mobile app.' },
  { id: 'F23', name: 'Management-UI', stage: 'usage', pattern: 'RP', layer: 'ui+server', summary: 'Provide a "Passkeys" section to view and manage registered passkeys.' },
  // Deletion
  { id: 'F24', name: 'Delete-Option', stage: 'deletion', pattern: 'RP', layer: 'ui+server', summary: 'Allow users to delete their passkeys.' },
  { id: 'F25', name: 'Authenticator-Cleanup', stage: 'deletion', pattern: 'OP', layer: 'ui', summary: 'Help users remove deleted passkeys from their authenticator.' },
  { id: 'F26', name: 'Deletion-Authentication', stage: 'deletion', pattern: 'AP', layer: 'ui+server', summary: 'Require fresh identity verification before removing a passkey.' },
  { id: 'F27', name: 'Deletion-Notification', stage: 'deletion', pattern: 'OP', layer: 'server', summary: 'Notify the user out-of-band when a passkey is deleted.' },
  { id: 'F28', name: 'Deletion-Confirmation', stage: 'deletion', pattern: 'OP', layer: 'ui+server', summary: 'Confirm before deleting; guard or warn when removing the last passkey.' },
] as const;

/**
 * Factors implemented in the MVP (v0.1). F10/F20/F21 are satisfied by
 * configuration defaults (no attachment restriction, empty allowCredentials,
 * no transport filtering) and are listed separately.
 */
export const MVP_FACTORS: readonly FactorId[] = [
  'F01', 'F02', 'F08', 'F13', 'F17', 'F18', 'F19', 'F23', 'F24', 'F26', 'F28',
];

/** Factors satisfied by the server's default WebAuthn options rather than a component. */
export const DEFAULT_CONFIG_FACTORS: readonly FactorId[] = ['F10', 'F20', 'F21'];

/** Looks up one factor by id and throws an error if not found. */
export function getFactor(id: FactorId): Factor {
  const f = FACTORS.find((x) => x.id === id);
  if (!f) throw new Error(`Unknown factor ${id}`);
  return f;
}

/** Attribute every component sets on its host element, e.g. data-passkey-factor="F23 F24". */
export const FACTOR_ATTRIBUTE = 'data-passkey-factor';
