import type { TurnkeyProvider } from '@turnkey/sdk-react';

export const TURNKEY_CONFIG: Parameters<typeof TurnkeyProvider>[0]['config'] = {
  apiBaseUrl: import.meta.env.VITE_TURNKEY_API_BASE_URL,
  defaultOrganizationId: import.meta.env.VITE_TURNKEY_PUBLIC_ORGANIZATION_ID,
};

// Sign-in codes are digits only and of this length, as the indexer is configured to send them
// (TURNKEY_OTP_LENGTH and TURNKEY_OTP_ALPHANUMERIC in comlink).
export const TURNKEY_EMAIL_OTP_LENGTH = 6;
