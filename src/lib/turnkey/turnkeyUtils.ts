import type { TurnkeyIframeClient, TurnkeyIndexedDbClient } from '@turnkey/sdk-browser';

import { STRING_KEYS, StringGetterFunction } from '@/constants/localization';

/**
 * Get wallets with accounts from the Turnkey indexedDB client.
 * @param tkClient - The Turnkey (indexedDB or authIframe) client to use.
 * @param organizationId - The organization ID to get wallets for.
 * @returns A list of wallets with accounts.
 */
export async function getWalletsWithAccountsFromClient(
  tkClient: TurnkeyIndexedDbClient | TurnkeyIframeClient,
  organizationId: string
) {
  const { wallets } = await tkClient.getWallets({ organizationId });

  const walletWithAccounts = await Promise.all(
    wallets.map(async (wallet) => {
      const { accounts } = await tkClient.getWalletAccounts({
        walletId: wallet.walletId,
        organizationId,
      });

      const accountsForWallet = accounts.filter(
        (account) => account.organizationId === organizationId
      );

      return { ...wallet, accounts: accountsForWallet };
    })
  );

  return walletWithAccounts;
}

// TODO: localize. There is no string for this in v4-localization yet.
const TURNSTILE_REFUSED_MESSAGE = 'The security check could not be completed. Please try again.';

export const parseTurnkeyError = (
  message: string,
  stringGetter: StringGetterFunction
): {
  errorMessage: string;
  shouldLog: boolean;
} => {
  if (message.includes('User has already registered using this email')) {
    return {
      errorMessage: stringGetter({ key: STRING_KEYS.USER_ALREADY_HAS_TURNKEY }),
      shouldLog: false,
    };
  }

  // The code entered was not accepted. Turnkey gives one answer for a wrong code and for one
  // entered too late ("the OTP code has either expired or is invalid"), so they cannot be told
  // apart here.
  if (
    message.includes('OTP code has either expired or is invalid') ||
    message.includes('Invalid OTP code')
  ) {
    return {
      errorMessage: stringGetter({ key: STRING_KEYS.INVALID_CODE }),
      shouldLog: false,
    };
  }

  // The token a correct code was exchanged for was used too late
  if (message.includes('OTP') && /expired/i.test(message)) {
    return {
      errorMessage: stringGetter({ key: STRING_KEYS.EXPIRED }),
      shouldLog: false,
    };
  }

  // Too many requests to the indexer, or too many codes requested from Turnkey
  if (
    message.includes('Too many requests') ||
    message.includes('Max number of OTPs have been initiated')
  ) {
    return {
      errorMessage: stringGetter({ key: STRING_KEYS.ERROR_MANY_REQUESTS }),
      shouldLog: false,
    };
  }

  // The indexer refused the bot check (Turnstile): the request had no token, or one it did not
  // accept. The next request runs a new check.
  if (message.includes('turnstileToken')) {
    return {
      errorMessage: stringGetter({
        key: STRING_KEYS.SOMETHING_WENT_WRONG_WITH_MESSAGE,
        params: { ERROR_MESSAGE: TURNSTILE_REFUSED_MESSAGE },
      }),
      shouldLog: false,
    };
  }

  return {
    errorMessage: stringGetter({
      key: STRING_KEYS.SOMETHING_WENT_WRONG_WITH_MESSAGE,
      params: { ERROR_MESSAGE: message },
    }),
    shouldLog: true,
  };
};
