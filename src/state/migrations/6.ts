import { PersistedState } from 'redux-persist';

export type PersistAppStateV6 = PersistedState & {
  wallet?: Record<string, unknown>;
};

/**
 * Removes turnkeyEmailOnboardingData from the wallet state. It carried an email sign-in over to
 * the tab that the emailed link opened, and email sign-in is now by a code entered in the same tab.
 */
export function migration6(state: PersistAppStateV6 | undefined) {
  if (!state) throw new Error('state must be defined');

  // Nothing was persisted for someone who is new to the app
  if (state.wallet == null) return state;

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { turnkeyEmailOnboardingData, ...restWallet } = state.wallet;

  return {
    ...state,
    wallet: restWallet,
  };
}
