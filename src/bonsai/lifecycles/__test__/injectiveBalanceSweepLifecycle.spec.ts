import type { OfflineSigner } from '@cosmjs/proto-signing';
import type { LocalWallet } from '@dydxprotocol/v4-client-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OnboardingState } from '@/constants/account';
import { DialogTypes } from '@/constants/dialogs';
import { DEFAULT_APP_ENVIRONMENT, ENVIRONMENT_CONFIG_MAP } from '@/constants/networks';
import { ConnectorType, WalletNetworkType } from '@/constants/wallets';

import type { RootState, RootStore } from '@/state/_store';
import { appQueryClient } from '@/state/appQueryClient';
import type { Withdraw } from '@/state/transfers';
import { walletEphemeralSlice } from '@/state/wallet';

import {
  GasSponsorshipError,
  GasSponsorshipErrorCode,
  type GasSponsorshipGrant,
  GasSponsorshipStatus,
  type requestGasSponsorship,
} from '@/lib/gasSponsorship';
import { localWalletManager } from '@/lib/hdKeyManager';
import { getInjectiveIbcTransferFee, type sendInjectiveUsdcToDydx } from '@/lib/injectiveTx';

import { loadableIdle, loadableLoaded } from '../../lib/loadable';
import { ComplianceStatus } from '../../types/summaryTypes';
import {
  type InjectiveSweepDeps,
  setUpInjectiveBalanceSweepLifecycle,
  sweepInjectiveUsdc,
} from '../injectiveBalanceSweepLifecycle';

const DYDX_ADDRESS = 'dydx1wau5mja7j7zdavtfq9lu7ejef05hm6ffenlcsn';
const INJECTIVE_ADDRESS = 'inj1hkhdaj2a2clmq5jq6mspsggqs32vynpk228q3r';
const OTHER_DYDX_ADDRESS = 'dydx199tqg4wdlnu4qjlxchpd7seg454937hjrknju4';
const OTHER_INJECTIVE_ADDRESS = 'inj1cml96vmptgw99syqrrz8az79xer2pcgp0a885r';
const SPONSOR_ADDRESS = 'inj1sponsor0000000000000000000000000000000';
const ENDPOINTS = ENVIRONMENT_CONFIG_MAP[DEFAULT_APP_ENVIRONMENT].endpoints;
const INJECTIVE_RPC_URL = ENDPOINTS.injectiveValidator;
const INDEXER_URL = ENDPOINTS.indexers[0]!.api;

const SIGNER = { name: 'signer of the Injective account' } as unknown as OfflineSigner;
const OTHER_SIGNER = { name: 'signer of another Injective account' } as unknown as OfflineSigner;

const USDC = (amount: number) => BigInt(Math.round(amount * 1_000_000));
const ENOUGH_INJ_FOR_GAS = getInjectiveIbcTransferFee();

const GRANT: GasSponsorshipGrant = {
  chainId: 'injective-1',
  granter: SPONSOR_ADDRESS,
  grantee: INJECTIVE_ADDRESS,
  feeDenom: 'inj',
  spendLimit: '200000000000000',
  expiresAt: '2026-12-01T00:00:00.000Z',
  allowedMessages: ['/ibc.applications.transfer.v1.MsgTransfer'],
  status: GasSponsorshipStatus.CONFIRMED,
  gasLimit: '400000',
  gasPrice: '500000000',
};

/**
 * The Injective account, the indexer and the chain, as far as the lifecycle deals with them.
 * A transfer that succeeds takes the USDC off the account.
 */
function createDeps(initial: { usdc?: bigint; inj?: bigint } = {}) {
  const balances = { usdc: initial.usdc ?? USDC(25), inj: initial.inj ?? BigInt(0) };
  let txCount = 0;

  const deps = {
    getInjectiveBalances: vi.fn(async (_rpcUrl: string, _injectiveAddress: string) => ({
      ...balances,
    })),
    requestGasSponsorship: vi.fn(async (_: Parameters<typeof requestGasSponsorship>[0]) => GRANT),
    sendInjectiveUsdcToDydx: vi.fn(async (_: Parameters<typeof sendInjectiveUsdcToDydx>[0]) => {
      balances.usdc = BigInt(0);
      txCount += 1;
      return `TXHASH${txCount}`;
    }),
  } satisfies InjectiveSweepDeps;

  return {
    deps,
    setUsdc: (usdc: bigint) => {
      balances.usdc = usdc;
    },
  };
}

describe('sweepInjectiveUsdc', () => {
  const account = {
    dydxAddress: DYDX_ADDRESS,
    injectiveAddress: INJECTIVE_ADDRESS,
    signer: SIGNER,
    injectiveRpcUrl: INJECTIVE_RPC_URL,
    indexerUrl: INDEXER_URL,
  };

  it('sends all the USDC to the dYdX address of the account, with gas paid by the sponsor', async () => {
    const { deps } = createDeps({ usdc: USDC(25.5) });
    expect(await sweepInjectiveUsdc(account, deps)).toEqual({
      swept: true,
      amount: USDC(25.5),
      txHash: 'TXHASH1',
      isSponsored: true,
    });

    expect(deps.requestGasSponsorship).toHaveBeenCalledTimes(1);
    expect(deps.requestGasSponsorship).toHaveBeenCalledWith({
      indexerUrl: INDEXER_URL,
      dydxAddress: DYDX_ADDRESS,
      injectiveAddress: INJECTIVE_ADDRESS,
    });
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledWith({
      rpcUrl: INJECTIVE_RPC_URL,
      signer: SIGNER,
      injectiveAddress: INJECTIVE_ADDRESS,
      dydxAddress: DYDX_ADDRESS,
      amount: '25500000',
      feeGranter: SPONSOR_ADDRESS,
      gasLimit: BigInt(400_000),
      gasPrice: BigInt(500_000_000),
    });
  });

  it('pays for gas itself, without asking the sponsor, when the account holds enough INJ', async () => {
    const { deps } = createDeps({ inj: ENOUGH_INJ_FOR_GAS });
    expect(await sweepInjectiveUsdc(account, deps)).toMatchObject({
      swept: true,
      isSponsored: false,
    });

    expect(deps.requestGasSponsorship).not.toHaveBeenCalled();
    expect(deps.sendInjectiveUsdcToDydx.mock.calls[0]![0]).toMatchObject({
      amount: '25000000',
      feeGranter: undefined,
      gasLimit: undefined,
      gasPrice: undefined,
    });
  });

  it('asks the sponsor when the account holds some INJ, but not enough', async () => {
    const { deps } = createDeps({ inj: ENOUGH_INJ_FOR_GAS - BigInt(1) });
    expect(await sweepInjectiveUsdc(account, deps)).toMatchObject({ isSponsored: true });
    expect(deps.requestGasSponsorship).toHaveBeenCalledTimes(1);
  });

  it('leaves less than a dollar where it is', async () => {
    const { deps } = createDeps({ usdc: USDC(0.999999) });
    expect(await sweepInjectiveUsdc(account, deps)).toEqual({ swept: false });
    expect(deps.requestGasSponsorship).not.toHaveBeenCalled();
    expect(deps.sendInjectiveUsdcToDydx).not.toHaveBeenCalled();
  });

  it('sends exactly a dollar', async () => {
    const { deps } = createDeps({ usdc: USDC(1) });
    expect(await sweepInjectiveUsdc(account, deps)).toMatchObject({ swept: true });
    expect(deps.sendInjectiveUsdcToDydx.mock.calls[0]![0].amount).toBe('1000000');
  });

  it('sends nothing when the sponsor refuses', async () => {
    const { deps } = createDeps();
    const refusal = new GasSponsorshipError('try again later', GasSponsorshipErrorCode.COOLDOWN);
    deps.requestGasSponsorship.mockRejectedValue(refusal);

    await expect(sweepInjectiveUsdc(account, deps)).rejects.toBe(refusal);
    expect(deps.sendInjectiveUsdcToDydx).not.toHaveBeenCalled();
  });

  it('fails when the transfer does', async () => {
    const { deps } = createDeps();
    deps.sendInjectiveUsdcToDydx.mockRejectedValue(new Error('Injective transfer failed'));
    await expect(sweepInjectiveUsdc(account, deps)).rejects.toThrow('Injective transfer failed');
  });
});

type AccountState = {
  chain?: WalletNetworkType;
  connectorType?: ConnectorType;
  // The account shown. null for a user who is not signed in.
  dydxAddress?: string | null;
  onboardingState?: OnboardingState;
  complianceStatus?: ComplianceStatus;
  isGeoRestricted?: boolean;
  withdraws?: Withdraw[];
  isSendingFromDialog?: boolean;
};

/** A store with just the state the lifecycle reads and the part it writes. */
function createStore(initial: AccountState = {}) {
  const listeners = new Set<() => void>();
  let state: RootState;

  const build = (
    {
      chain = WalletNetworkType.Evm,
      connectorType = ConnectorType.Injected,
      dydxAddress = DYDX_ADDRESS,
      onboardingState = OnboardingState.AccountConnected,
      complianceStatus = ComplianceStatus.COMPLIANT,
      isGeoRestricted = false,
      withdraws = [],
      isSendingFromDialog = false,
    }: AccountState,
    walletEphemeral = walletEphemeralSlice.getInitialState()
  ) =>
    ({
      app: { selectedNetwork: DEFAULT_APP_ENVIRONMENT },
      account: { onboardingState },
      dialogs: {
        activeDialog: isSendingFromDialog ? DialogTypes.InjectiveDeposit() : undefined,
      },
      raw: {
        compliance: {
          geo: loadableIdle(),
          geoHeaders: isGeoRestricted ? loadableLoaded({ status: 'restricted' }) : loadableIdle(),
          sourceAddressScreenV2: loadableIdle(),
          solanaAddressScreen: loadableIdle(),
          localAddressScreenV2: loadableLoaded({ status: complianceStatus }),
        },
      },
      transfers: {
        transfersByDydxAddress: dydxAddress == null ? {} : { [dydxAddress]: withdraws },
      },
      wallet: {
        sourceAccount: { chain, walletInfo: { connectorType } },
        localWallet:
          dydxAddress == null ? undefined : { address: dydxAddress, subaccountNumber: 0 },
      },
      walletEphemeral,
    }) as unknown as RootState;

  const notify = () => listeners.forEach((listener) => listener());
  state = build(initial);

  const store = {
    getState: () => state,
    dispatch: (action: any) => {
      state = {
        ...state,
        walletEphemeral: walletEphemeralSlice.reducer(state.walletEphemeral, action),
      };
      notify();
      return action;
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as RootStore;
  localWalletManager.setStore(store);

  return {
    store,
    setAccount: (account: AccountState) => {
      state = build(account, state.walletEphemeral);
      notify();
    },
    // Whether the app is looking after the Injective balance, so that the user is not prompted
    isAutoSweepActive: () => state.walletEphemeral.injectiveAutoSweepActive,
  };
}

/** Has the app hold the wallets of an account, as it does once the user has signed in. */
function holdWallets(
  dydxAddress = DYDX_ADDRESS,
  injectiveAddress = INJECTIVE_ADDRESS,
  signer = SIGNER
) {
  localWalletManager.setLocalWallet(
    { address: dydxAddress } as LocalWallet,
    { address: injectiveAddress, offlineSigner: signer } as LocalWallet
  );
}

/** A withdrawal that has left dYdX and whose transfer onwards from Injective is yet to be made. */
function getWithdrawOnItsWayOut(): Withdraw {
  return {
    id: 'withdraw-1',
    type: 'withdraw',
    transactions: [
      { chainId: 'dydx-mainnet-1', txHash: 'DYDXTX', status: 'success' },
      { chainId: 'injective-1', status: 'idle' },
    ],
    estimatedAmountUsd: '25',
    isInstantWithdraw: false,
    destinationChainId: '42161',
    transferAssetRelease: null,
    status: 'pending',
    updatedAt: Date.now(),
    txHash: 'DYDXTX',
  };
}

describe('setUpInjectiveBalanceSweepLifecycle', () => {
  const POLL = 30_000;
  let tearDowns: Array<() => void> = [];

  // Lets a look at the balance, and the transfer it sets off, run their course.
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(0);
    }
  };

  const setUp = (store: RootStore, deps: InjectiveSweepDeps) => {
    const tearDown = setUpInjectiveBalanceSweepLifecycle(store, deps);
    tearDowns.push(tearDown);
    return tearDown;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    tearDowns.forEach((tearDown) => tearDown());
    tearDowns = [];
    appQueryClient.clear();
    localWalletManager.clearLocalWallet();
    vi.useRealTimers();
  });

  it('sends on the USDC that is on Injective, and does not prompt the user', async () => {
    const { store, isAutoSweepActive } = createStore();
    holdWallets();
    const { deps } = createDeps({ usdc: USDC(25) });
    setUp(store, deps);
    expect(isAutoSweepActive()).toBe(true);
    await settle();

    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledWith({
      rpcUrl: INJECTIVE_RPC_URL,
      signer: SIGNER,
      injectiveAddress: INJECTIVE_ADDRESS,
      dydxAddress: DYDX_ADDRESS,
      amount: '25000000',
      feeGranter: SPONSOR_ADDRESS,
      gasLimit: BigInt(400_000),
      gasPrice: BigInt(500_000_000),
    });
    expect(deps.requestGasSponsorship).toHaveBeenCalledWith({
      indexerUrl: INDEXER_URL,
      dydxAddress: DYDX_ADDRESS,
      injectiveAddress: INJECTIVE_ADDRESS,
    });
    expect(isAutoSweepActive()).toBe(true);

    // And that is that: it is sent once.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
  });

  it('sends on a deposit that arrives while the user is in the app', async () => {
    const { store } = createStore();
    holdWallets();
    const { deps, setUsdc } = createDeps({ usdc: BigInt(0) });
    setUp(store, deps);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(deps.sendInjectiveUsdcToDydx).not.toHaveBeenCalled();

    setUsdc(USDC(100));
    await vi.advanceTimersByTimeAsync(POLL);
    await settle();
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
    expect(deps.sendInjectiveUsdcToDydx.mock.calls[0]![0].amount).toBe('100000000');

    // And the next one after it.
    setUsdc(USDC(7));
    await vi.advanceTimersByTimeAsync(POLL);
    await settle();
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(2);
    expect(deps.sendInjectiveUsdcToDydx.mock.calls[1]![0].amount).toBe('7000000');
  });

  it('sends on a deposit as soon as the app learns it has arrived', async () => {
    const { store } = createStore();
    holdWallets();
    const { deps, setUsdc } = createDeps({ usdc: BigInt(0) });
    setUp(store, deps);
    await settle();

    setUsdc(USDC(100));
    // As the app does when a deposit it is tracking reaches Injective.
    appQueryClient.invalidateQueries({ queryKey: ['injectiveBalances'] });
    await settle();
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
  });

  it('leaves less than a dollar where it is', async () => {
    const { store, isAutoSweepActive } = createStore();
    holdWallets();
    const { deps } = createDeps({ usdc: USDC(0.5) });
    setUp(store, deps);
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(deps.requestGasSponsorship).not.toHaveBeenCalled();
    expect(deps.sendInjectiveUsdcToDydx).not.toHaveBeenCalled();
    expect(isAutoSweepActive()).toBe(true);
  });

  it('waits for the account and its wallets', async () => {
    const { store, setAccount, isAutoSweepActive } = createStore({ dydxAddress: null });
    const { deps } = createDeps();
    setUp(store, deps);
    await settle();
    expect(isAutoSweepActive()).toBe(false);

    // The account is shown before the app has derived its wallets.
    setAccount({});
    await settle();
    expect(isAutoSweepActive()).toBe(false);
    expect(deps.getInjectiveBalances).not.toHaveBeenCalled();

    holdWallets();
    await settle();
    expect(isAutoSweepActive()).toBe(true);
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
  });

  describe('leaves the balance to the user, who is prompted to send it on, for', () => {
    const expectLeftToUser = async (account: AccountState, hold = holdWallets) => {
      const { store, isAutoSweepActive } = createStore(account);
      hold();
      const { deps } = createDeps();
      setUp(store, deps);
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(isAutoSweepActive()).toBe(false);
      expect(deps.getInjectiveBalances).not.toHaveBeenCalled();
      expect(deps.requestGasSponsorship).not.toHaveBeenCalled();
      expect(deps.sendInjectiveUsdcToDydx).not.toHaveBeenCalled();
    };

    it('a Cosmos wallet, which would have to be asked to sign', async () => {
      await expectLeftToUser({
        chain: WalletNetworkType.Cosmos,
        connectorType: ConnectorType.Cosmos,
      });
    });

    it('an account that is blocked', async () => {
      await expectLeftToUser({ complianceStatus: ComplianceStatus.BLOCKED });
    });

    it('an account that is close-only', async () => {
      await expectLeftToUser({ complianceStatus: ComplianceStatus.CLOSE_ONLY });
      await expectLeftToUser({ complianceStatus: ComplianceStatus.FIRST_STRIKE_CLOSE_ONLY });
    });

    it('an account that is only being viewed', async () => {
      // The app holds the wallets of one account while another is shown.
      await expectLeftToUser({ dydxAddress: OTHER_DYDX_ADDRESS });
      await expectLeftToUser({ onboardingState: OnboardingState.WalletConnected });
      await expectLeftToUser({ connectorType: ConnectorType.Test });
    });

    it('an account whose Injective wallet cannot sign', async () => {
      await expectLeftToUser({}, () =>
        localWalletManager.setLocalWallet(
          { address: DYDX_ADDRESS } as LocalWallet,
          { address: INJECTIVE_ADDRESS } as LocalWallet
        )
      );
    });
  });

  describe('while a withdrawal is passing through Injective', () => {
    it('does not send the USDC back', async () => {
      const { store, setAccount, isAutoSweepActive } = createStore({
        withdraws: [getWithdrawOnItsWayOut()],
      });
      holdWallets();
      const { deps, setUsdc } = createDeps({ usdc: USDC(25) });
      setUp(store, deps);
      await vi.advanceTimersByTimeAsync(2 * 60_000);

      expect(deps.requestGasSponsorship).not.toHaveBeenCalled();
      expect(deps.sendInjectiveUsdcToDydx).not.toHaveBeenCalled();
      // Nor is the user asked to.
      expect(isAutoSweepActive()).toBe(true);

      // The withdrawal goes on its way, and the next deposit is sent on as usual.
      setUsdc(BigInt(0));
      const withdraw = getWithdrawOnItsWayOut();
      setAccount({
        withdraws: [
          {
            ...withdraw,
            status: 'success',
            transactions: withdraw.transactions.map((tx) => ({ ...tx, status: 'success' })),
          },
        ],
      });
      await vi.advanceTimersByTimeAsync(POLL);
      setUsdc(USDC(40));
      await vi.advanceTimersByTimeAsync(POLL);
      await settle();
      expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
      expect(deps.sendInjectiveUsdcToDydx.mock.calls[0]![0].amount).toBe('40000000');
    });

    it('brings back what a withdrawal that got stuck has left behind', async () => {
      const { store } = createStore({ withdraws: [getWithdrawOnItsWayOut()] });
      holdWallets();
      const { deps } = createDeps({ usdc: USDC(25) });
      setUp(store, deps);

      // Nothing else in the state changes: the withdrawal just stops being recent.
      await vi.advanceTimersByTimeAsync(9 * 60_000);
      expect(deps.sendInjectiveUsdcToDydx).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(60_000 + POLL);
      await settle();
      expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
    });

    it('is not held up by the withdrawals of another account', async () => {
      const { store } = createStore({ dydxAddress: OTHER_DYDX_ADDRESS });
      holdWallets(OTHER_DYDX_ADDRESS, OTHER_INJECTIVE_ADDRESS, OTHER_SIGNER);
      // A withdrawal of the first account, kept from an earlier session.
      (store.getState().transfers.transfersByDydxAddress as Record<string, Withdraw[]>)[
        DYDX_ADDRESS
      ] = [getWithdrawOnItsWayOut()];
      const { deps } = createDeps();
      setUp(store, deps);
      await settle();
      expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
    });
  });

  it('stands back while the user is sending the balance on themselves', async () => {
    const { store, setAccount } = createStore({ isSendingFromDialog: true });
    holdWallets();
    const { deps } = createDeps();
    setUp(store, deps);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(deps.requestGasSponsorship).not.toHaveBeenCalled();
    expect(deps.sendInjectiveUsdcToDydx).not.toHaveBeenCalled();

    // They close the dialog without having sent it.
    setAccount({});
    await vi.advanceTimersByTimeAsync(POLL);
    await settle();
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
  });

  it('makes one transfer at a time', async () => {
    const { store } = createStore();
    holdWallets();
    const { deps, setUsdc } = createDeps();
    let finishTransfer: (txHash: string) => void = () => {};
    deps.sendInjectiveUsdcToDydx.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishTransfer = resolve;
        })
    );
    setUp(store, deps);

    // The transfer takes its time, while the balance is looked at again and again.
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
    expect(deps.requestGasSponsorship).toHaveBeenCalledTimes(1);

    setUsdc(BigInt(0));
    finishTransfer('TXHASH');
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
  });

  it('does not send again what a node has not seen leave yet', async () => {
    const { store } = createStore();
    holdWallets();
    const { deps, setUsdc } = createDeps();
    // The transfer is made, and the balance read right after it is still the old one.
    let readsBeforeTransfer = 0;
    deps.sendInjectiveUsdcToDydx.mockImplementationOnce(async () => {
      readsBeforeTransfer = deps.getInjectiveBalances.mock.calls.length;
      return 'TXHASH';
    });
    setUp(store, deps);
    await settle();
    await vi.advanceTimersByTimeAsync(5_000);

    // The balance has been read again since, with the USDC still there, and was not acted on.
    expect(readsBeforeTransfer).toBeGreaterThan(0);
    expect(deps.getInjectiveBalances.mock.calls.length).toBeGreaterThan(readsBeforeTransfer);
    expect(await deps.getInjectiveBalances.mock.results.at(-1)!.value).toMatchObject({
      usdc: USDC(25),
    });
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);

    setUsdc(BigInt(0));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
  });

  describe('when a transfer fails', () => {
    it('prompts the user, and stops once a later try has gone through', async () => {
      const { store, isAutoSweepActive } = createStore();
      holdWallets();
      const { deps } = createDeps();
      deps.requestGasSponsorship.mockRejectedValueOnce(
        new GasSponsorshipError('try again later', GasSponsorshipErrorCode.COOLDOWN)
      );
      setUp(store, deps);
      await settle();

      expect(deps.requestGasSponsorship).toHaveBeenCalledTimes(1);
      expect(deps.sendInjectiveUsdcToDydx).not.toHaveBeenCalled();
      expect(isAutoSweepActive()).toBe(false);

      await vi.advanceTimersByTimeAsync(POLL);
      await settle();
      expect(deps.requestGasSponsorship).toHaveBeenCalledTimes(2);
      expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
      expect(isAutoSweepActive()).toBe(true);
    });

    it('waits longer before each further try', async () => {
      const { store, isAutoSweepActive } = createStore();
      holdWallets();
      const { deps } = createDeps();
      deps.sendInjectiveUsdcToDydx.mockRejectedValue(new Error('Injective transfer failed'));
      setUp(store, deps);
      await settle();
      expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);

      // The time since the first try, which failed at 0:00.
      let elapsed = 0;
      const triesBy = async (seconds: number) => {
        await vi.advanceTimersByTimeAsync(seconds * 1000 - elapsed);
        await settle();
        elapsed = seconds * 1000;
        return deps.sendInjectiveUsdcToDydx.mock.calls.length;
      };
      // Half a minute later, at 0:30
      expect(await triesBy(25)).toBe(1);
      expect(await triesBy(35)).toBe(2);
      // A minute after that, at 1:30
      expect(await triesBy(85)).toBe(2);
      expect(await triesBy(95)).toBe(3);
      // Two minutes after that, at 3:30
      expect(await triesBy(205)).toBe(3);
      expect(await triesBy(215)).toBe(4);
      // And every five minutes from then on, at 8:30 and 13:30
      expect(await triesBy(505)).toBe(4);
      expect(await triesBy(515)).toBe(5);
      expect(await triesBy(805)).toBe(5);
      expect(await triesBy(815)).toBe(6);
      expect(isAutoSweepActive()).toBe(false);
    });

    it('stops prompting once the user has sent the balance on themselves', async () => {
      const { store, isAutoSweepActive } = createStore();
      holdWallets();
      const { deps, setUsdc } = createDeps();
      deps.sendInjectiveUsdcToDydx.mockRejectedValue(new Error('Injective transfer failed'));
      setUp(store, deps);
      await settle();
      expect(isAutoSweepActive()).toBe(false);

      setUsdc(BigInt(0));
      await vi.advanceTimersByTimeAsync(POLL);
      await settle();
      expect(isAutoSweepActive()).toBe(true);
      expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);

      // The next deposit is not made to wait for the earlier failure.
      deps.sendInjectiveUsdcToDydx.mockResolvedValue('TXHASH');
      setUsdc(USDC(10));
      await vi.advanceTimersByTimeAsync(POLL);
      await settle();
      expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(2);
    });

    it('stops prompting when the transfer turns out to have gone through', async () => {
      const { store, isAutoSweepActive } = createStore();
      holdWallets();
      const { deps, setUsdc } = createDeps();
      // The transfer is made, and confirming it times out.
      deps.sendInjectiveUsdcToDydx.mockImplementationOnce(async () => {
        setUsdc(BigInt(0));
        throw new Error('transaction was submitted but was not yet found on the chain');
      });
      setUp(store, deps);
      await settle();

      expect(isAutoSweepActive()).toBe(true);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);
    });
  });

  it('starts afresh for another account', async () => {
    const { store, setAccount, isAutoSweepActive } = createStore();
    holdWallets();
    const { deps, setUsdc } = createDeps();
    deps.sendInjectiveUsdcToDydx.mockRejectedValueOnce(new Error('Injective transfer failed'));
    setUp(store, deps);
    await settle();
    expect(isAutoSweepActive()).toBe(false);

    // The user signs out, and into another account.
    localWalletManager.clearLocalWallet();
    setAccount({ dydxAddress: null });
    expect(isAutoSweepActive()).toBe(false);

    setUsdc(USDC(3));
    setAccount({ dydxAddress: OTHER_DYDX_ADDRESS });
    holdWallets(OTHER_DYDX_ADDRESS, OTHER_INJECTIVE_ADDRESS, OTHER_SIGNER);
    // Neither the prompt nor the wait of the first account is carried over.
    expect(isAutoSweepActive()).toBe(true);
    await settle();

    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(2);
    expect(deps.sendInjectiveUsdcToDydx.mock.calls[1]![0]).toMatchObject({
      signer: OTHER_SIGNER,
      injectiveAddress: OTHER_INJECTIVE_ADDRESS,
      dydxAddress: OTHER_DYDX_ADDRESS,
      amount: '3000000',
    });
    expect(deps.requestGasSponsorship.mock.calls[1]![0]).toMatchObject({
      dydxAddress: OTHER_DYDX_ADDRESS,
      injectiveAddress: OTHER_INJECTIVE_ADDRESS,
    });
  });

  it('ignores the result for an account the user has left', async () => {
    const { store, setAccount, isAutoSweepActive } = createStore();
    holdWallets();
    const { deps } = createDeps();
    let failTransfer: (error: Error) => void = () => {};
    deps.sendInjectiveUsdcToDydx.mockImplementationOnce(
      () =>
        new Promise<string>((_, reject) => {
          failTransfer = reject;
        })
    );
    setUp(store, deps);
    await settle();
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(1);

    // The user switches account while the transfer of the first is still being made.
    setAccount({ dydxAddress: OTHER_DYDX_ADDRESS });
    holdWallets(OTHER_DYDX_ADDRESS, OTHER_INJECTIVE_ADDRESS, OTHER_SIGNER);
    await settle();
    expect(deps.sendInjectiveUsdcToDydx).toHaveBeenCalledTimes(2);
    expect(isAutoSweepActive()).toBe(true);

    failTransfer(new Error('Injective transfer failed'));
    await settle();
    expect(isAutoSweepActive()).toBe(true);
  });

  it('keeps watching the same balance however the state around the account changes', async () => {
    const { store, setAccount } = createStore();
    holdWallets();
    const { deps } = createDeps({ usdc: BigInt(0) });
    setUp(store, deps);
    await settle();
    const reads = deps.getInjectiveBalances.mock.calls.length;

    // The compliance of the account is loaded again, to the same result.
    setAccount({});
    setAccount({ complianceStatus: ComplianceStatus.FIRST_STRIKE });
    setAccount({});
    await settle();
    expect(deps.getInjectiveBalances).toHaveBeenCalledTimes(reads);
  });

  it('stops when it is torn down', async () => {
    const { store, isAutoSweepActive } = createStore();
    holdWallets();
    const { deps, setUsdc } = createDeps({ usdc: BigInt(0) });
    const tearDown = setUp(store, deps);
    await settle();
    expect(isAutoSweepActive()).toBe(true);

    tearDown();
    expect(isAutoSweepActive()).toBe(false);
    const reads = deps.getInjectiveBalances.mock.calls.length;
    setUsdc(USDC(25));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(deps.getInjectiveBalances).toHaveBeenCalledTimes(reads);
    expect(deps.sendInjectiveUsdcToDydx).not.toHaveBeenCalled();
  });
});
