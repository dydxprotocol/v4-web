import type { PayloadAction } from '@reduxjs/toolkit';
import { createSlice } from '@reduxjs/toolkit';

import { WalletInfo, WalletNetworkType } from '@/constants/wallets';
import { TurnkeyEmailOnboardingData, TurnkeyWallet } from '@/types/turnkey';

export type SourceAccount = {
  address?: string;
  chain?: WalletNetworkType;
  encryptedSignature?: string;
  walletInfo?: WalletInfo;
};

// NOTE: This app slice is persisted via redux-persist. Changes to this type may require migrations.
export interface WalletState {
  sourceAccount: SourceAccount;
  localWallet?: {
    address?: string;
    solanaAddress?: string;
    subaccountNumber?: number;
  };
  turnkeyEmailOnboardingData?: TurnkeyEmailOnboardingData;
  turnkeyPrimaryWallet?: TurnkeyWallet;
}

const initialState: WalletState = {
  sourceAccount: {
    address: undefined,
    chain: undefined,
    encryptedSignature: undefined,
    walletInfo: undefined,
  },
  localWallet: {
    address: undefined,
    subaccountNumber: 0,
  },
  turnkeyEmailOnboardingData: undefined,
  turnkeyPrimaryWallet: undefined,
};

export const walletSlice = createSlice({
  name: 'wallet',
  initialState,
  reducers: {
    setSourceAddress: (
      state,
      action: PayloadAction<{ address: string; chain: WalletNetworkType }>
    ) => {
      const { address, chain } = action.payload;
      if (!state.sourceAccount) {
        throw new Error('cannot set source address if source account is not defined');
      }

      // if the source wallet address has changed, clear the derived signature
      if (state.sourceAccount.address !== address) {
        state.sourceAccount.encryptedSignature = undefined;
      }

      state.sourceAccount.address = address;
      state.sourceAccount.chain = chain;
    },
    setWalletInfo: (state, action: PayloadAction<WalletInfo>) => {
      state.sourceAccount.walletInfo = action.payload;
    },
    setSavedEncryptedSignature: (state, action: PayloadAction<string>) => {
      if (state.sourceAccount.chain === WalletNetworkType.Cosmos) {
        throw new Error('cosmos wallets should not require signatures for derived addresses');
      }

      state.sourceAccount.encryptedSignature = action.payload;
    },
    clearSavedEncryptedSignature: (state) => {
      state.sourceAccount.encryptedSignature = undefined;
    },
    setLocalWallet: (
      state,
      {
        payload,
      }: PayloadAction<{ address?: string; solanaAddress?: string; subaccountNumber?: number }>
    ) => {
      state.localWallet = payload;
    },
    setTurnkeyEmailOnboardingData: (state, action: PayloadAction<TurnkeyEmailOnboardingData>) => {
      state.turnkeyEmailOnboardingData = action.payload;
    },
    clearTurnkeyEmailOnboardingData: (state) => {
      state.turnkeyEmailOnboardingData = undefined;
    },
    setTurnkeyPrimaryWallet: (state, action: PayloadAction<TurnkeyWallet>) => {
      state.turnkeyPrimaryWallet = action.payload;
    },
    clearTurnkeyPrimaryWallet: (state) => {
      state.turnkeyPrimaryWallet = undefined;
    },
    clearSourceAccount: (state) => {
      state.sourceAccount = {
        address: undefined,
        chain: undefined,
        encryptedSignature: undefined,
        walletInfo: undefined,
      };
      state.turnkeyPrimaryWallet = undefined;
    },
  },
});

export interface WalletEphemeralState {
  localWalletNonce?: number;
  hdKeyNonce?: number;
  // The Turnkey account still permits only an earlier deposit route, and bringing it up to date
  // needs the user to sign in again
  turnkeyDepositPolicyNeedsSignIn: boolean;
  // The app is sending the USDC that arrives on the account's Injective address on to dYdX.
  // While it is not, the user is asked to send it themselves.
  injectiveAutoSweepActive: boolean;
}

const initialEphemeralState: WalletEphemeralState = {
  localWalletNonce: undefined,
  hdKeyNonce: undefined,
  turnkeyDepositPolicyNeedsSignIn: false,
  injectiveAutoSweepActive: false,
};

export const walletEphemeralSlice = createSlice({
  name: 'walletEphemeral',
  initialState: initialEphemeralState,
  reducers: {
    setLocalWalletNonce: (state, action: PayloadAction<number | undefined>) => {
      state.localWalletNonce = action.payload;
    },
    setHdKeyNonce: (state, action: PayloadAction<number | undefined>) => {
      state.hdKeyNonce = action.payload;
    },
    setTurnkeyDepositPolicyNeedsSignIn: (state, action: PayloadAction<boolean>) => {
      state.turnkeyDepositPolicyNeedsSignIn = action.payload;
    },
    setInjectiveAutoSweepActive: (state, action: PayloadAction<boolean>) => {
      state.injectiveAutoSweepActive = action.payload;
    },
  },
});

export const {
  setSourceAddress,
  setWalletInfo,
  setSavedEncryptedSignature,
  clearSavedEncryptedSignature,
  clearSourceAccount,
  setLocalWallet,
  setTurnkeyEmailOnboardingData,
  clearTurnkeyEmailOnboardingData,
  setTurnkeyPrimaryWallet,
  clearTurnkeyPrimaryWallet,
} = walletSlice.actions;

export const {
  setLocalWalletNonce,
  setHdKeyNonce,
  setTurnkeyDepositPolicyNeedsSignIn,
  setInjectiveAutoSweepActive,
} = walletEphemeralSlice.actions;
