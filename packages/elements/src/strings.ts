/**
 * Every word the components display in one object
 * The wordind is deliberately fixed and follows the FIDO Design Guidelines
 */
export const STRINGS = {
  promoTitle: 'Create a passkey',
  promoBody:
    'Sign in faster and more securely with your fingerprint, face, or screen lock. Passkeys can’t be guessed or phished.',
  createPasskey: 'Create a passkey',
  notNow: 'Not now',

  managerTitle: 'Passkeys',
  managerBody:
    'Passkeys let you sign in with your fingerprint, face, screen lock, or a security key instead of a password.',
  managerEmpty: 'You don’t have any passkeys yet.',
  created: 'Created',
  lastUsed: 'Last used',
  neverUsed: 'Not used yet',
  synced: 'Synced',
  deviceBound: 'This device only',
  delete: 'Delete',
  cancel: 'Cancel',
  close: 'Close',

  deleteTitle: 'Delete this passkey?',
  deleteBody: (name: string) => `“${name}” will no longer work to sign in to this account.`,
  deleteLastWarning:
    'This is your only passkey. After deleting it, you’ll need to use your other sign-in method.',
  lastGuardTitle: 'You can’t delete your only passkey',
  lastGuardBody:
    'You don’t have another way to sign in. Create another passkey first so you don’t lose access to your account.',

  signIn: 'Sign in with a passkey',
  fallbackHeading: 'Other ways to sign in',

  reauthTitle: 'Confirm it’s you',
  reauthBody: 'For your security, confirm your identity before changing your passkeys.',
  reauthPasskey: 'Use a passkey',
  reauthPassword: 'Password',
  reauthConfirm: 'Confirm',
  reauthOr: 'or',

  errors: {
    generic: 'Something went wrong. Please try again.',
    verification: 'We couldn’t verify that passkey. Please try again.',
    alreadyRegistered: 'A passkey for this account already exists on this device or password manager.',
    unsupported: 'This browser doesn’t support passkeys.',
    expired: 'That took too long. Please try again.',
    unknownPasskey: 'That passkey isn’t registered with this site. It may have been deleted.',
  },
} as const;
