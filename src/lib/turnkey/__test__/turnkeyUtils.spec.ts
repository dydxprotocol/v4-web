import { describe, expect, it } from 'vitest';

import { STRING_KEYS, StringGetterFunction } from '@/constants/localization';

import { parseTurnkeyError } from '../turnkeyUtils';

// Gives the key in place of its text, with the message it was given, if any
const stringGetter = (({ key, params }: { key: string; params?: { ERROR_MESSAGE?: string } }) =>
  params?.ERROR_MESSAGE ? `${key}: ${params.ERROR_MESSAGE}` : key) as StringGetterFunction;

describe('parseTurnkeyError', () => {
  it.each([
    // Turnkey's answer to a wrong code and to an expired one alike, as mainnet's indexer passed
    // it on for an expired code on 2026-12-17
    [
      'Backend Error: OTP verification failed: Turnkey error 16: the OTP code has either expired or is invalid (Details: [])',
      'INVALID_CODE',
    ],
    // The wording Turnkey's own SDK looks for
    ['Backend Error: OTP verification failed: Turnkey error 3: Invalid OTP code', 'INVALID_CODE'],
    // The indexer's answer to a code that was verified too long ago
    ['Backend Error: OTP login failed: OTP verification token has expired', 'EXPIRED'],
    // The indexer's own rate limit, and Turnkey's limit on codes per address
    ['Backend Error: Too many requests', 'ERROR_MANY_REQUESTS'],
    [
      'Backend Error: OTP initialization failed: Max number of OTPs have been initiated',
      'ERROR_MANY_REQUESTS',
    ],
    ['Backend Error: User has already registered using this email', 'USER_ALREADY_HAS_TURNKEY'],
  ] as const)('shows a message of its own for "%s"', (message, key) => {
    expect(parseTurnkeyError(message, stringGetter)).toEqual({
      errorMessage: STRING_KEYS[key],
      shouldLog: false,
    });
  });

  it.each([
    // The indexer's answers to a request it refuses for its bot check
    'Backend Error: turnstileToken is required',
    'Backend Error: turnstileToken is invalid or expired, please complete the challenge again',
  ])('asks to try again for "%s", without the name of the field', (message) => {
    expect(parseTurnkeyError(message, stringGetter)).toEqual({
      errorMessage: `${STRING_KEYS.SOMETHING_WENT_WRONG_WITH_MESSAGE}: The security check could not be completed. Please try again.`,
      shouldLog: false,
    });
  });

  it('shows and logs any other error as it is', () => {
    const message = 'Backend Error: Social signin failed: the token has expired';

    expect(parseTurnkeyError(message, stringGetter)).toEqual({
      errorMessage: `${STRING_KEYS.SOMETHING_WENT_WRONG_WITH_MESSAGE}: ${message}`,
      shouldLog: true,
    });
  });
});
