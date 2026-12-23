/**
 * Why a migration to Arcus could not go ahead. The code decides what the user is told; `detail`
 * is for logs.
 */
export type ArcusMigrationErrorCode =
  // The dYdX key is not available to sign with, or is not the key of the connected dYdX address
  | 'missing_key'
  // The address to credit on Arcus is not a valid EVM address
  | 'invalid_arcus_address'
  // The dYdX address has no trading history that makes it eligible to link
  | 'not_eligible'
  // The dYdX address is already linked to a different Arcus address
  | 'linked_elsewhere'
  // Arcus or Fun refused the Arcus address after screening it
  | 'address_blocked'
  // Linking is switched off or closed on Arcus
  | 'unavailable'
  // Arcus recorded the link but could not grant access yet. Sending it again completes it.
  | 'link_incomplete'
  // Any other failure to link
  | 'link_failed'
  // Fun did not return a usable deposit address
  | 'deposit_address_failed'
  // The transfer out of dYdX failed, or was not attempted
  | 'transfer_failed';

export class ArcusMigrationError extends Error {
  constructor(
    public code: ArcusMigrationErrorCode,
    public detail?: string
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ArcusMigrationError';
  }
}

export const isArcusMigrationError = (error: unknown): error is ArcusMigrationError =>
  error instanceof ArcusMigrationError;

/**
 * What to tell the user. Only codes reached before the transfer step are listed as "nothing has
 * moved": once the transfer is signed, the transfer's own status takes over.
 */
export const ARCUS_MIGRATION_ERROR_MESSAGES: Record<ArcusMigrationErrorCode, string> = {
  missing_key: 'Your dYdX account is locked. Reconnect your wallet and try again.',
  invalid_arcus_address: 'The connected wallet address cannot be used on Arcus.',
  not_eligible:
    'This dYdX account is not eligible for an Arcus invite. You can still withdraw your funds.',
  linked_elsewhere:
    'This dYdX account is already linked to a different Arcus address. Connect that wallet to migrate.',
  address_blocked: 'This wallet address cannot be used on Arcus.',
  unavailable: 'Migration to Arcus is not available right now. No funds have moved.',
  link_incomplete: 'Arcus has not finished setting up your access. Try again. No funds have moved.',
  link_failed: 'Could not link your dYdX account to Arcus. Try again. No funds have moved.',
  deposit_address_failed: 'Could not prepare your Arcus deposit. Try again. No funds have moved.',
  transfer_failed: 'The transfer could not be sent. Try again.',
};
