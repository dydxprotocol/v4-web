import { describe, expect, it } from 'vitest';

import { migration6 } from '../6';

const SOURCE_ACCOUNT = {
  address: '0x0000000000000000000000000000000000000001',
  encryptedSignature: 'encrypted-signature',
};

describe('migration6', () => {
  it('removes turnkeyEmailOnboardingData and keeps the rest of the wallet state', () => {
    const result = migration6({
      _persist: { version: 6, rehydrated: true },
      wallet: {
        sourceAccount: SOURCE_ACCOUNT,
        turnkeyEmailOnboardingData: {
          salt: 'salt',
          organizationId: 'organization-id',
          userId: 'user-id',
          userEmail: 'trader@example.com',
          dydxAddress: '',
        },
      },
    });

    expect(result).toEqual({
      _persist: { version: 6, rehydrated: true },
      wallet: { sourceAccount: SOURCE_ACCOUNT },
    });
  });

  it('leaves a wallet state without turnkeyEmailOnboardingData as it is', () => {
    const state = {
      _persist: { version: 6, rehydrated: true },
      wallet: { sourceAccount: SOURCE_ACCOUNT },
    };

    expect(migration6(state)).toEqual(state);
  });

  it('leaves a state with nothing persisted for the wallet as it is', () => {
    const state = { _persist: { version: -1, rehydrated: true } };

    expect(migration6(state)).toEqual(state);
  });
});
