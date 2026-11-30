import type { OfflineSigner } from '@cosmjs/proto-signing';
import { QueryObserver } from '@tanstack/react-query';
import { shallowEqual } from 'react-redux';

import { DialogTypes } from '@/constants/dialogs';
import { ENVIRONMENT_CONFIG_MAP } from '@/constants/networks';
import { timeUnits } from '@/constants/time';
import { IS_GAS_SPONSORSHIP_ENABLED } from '@/constants/transfers';
import { WalletNetworkType } from '@/constants/wallets';

import type { EndpointsConfig } from '@/hooks/useEndpointsConfig';

import type { RootState, RootStore } from '@/state/_store';
import { appQueryClient } from '@/state/appQueryClient';
import { getSelectedNetwork } from '@/state/appSelectors';
import { createAppSelector } from '@/state/appTypes';
import { getActiveDialog } from '@/state/dialogsSelectors';
import {
  getTransfersByAddress,
  selectHasNonExpiredPendingWithdraws,
} from '@/state/transfersSelectors';
import { setInjectiveAutoSweepActive } from '@/state/wallet';
import { getIsInjectiveAutoSweepActive, getLocalWalletNonce } from '@/state/walletSelectors';

import { type GasSponsorshipGrant, requestGasSponsorship } from '@/lib/gasSponsorship';
import { localWalletManager } from '@/lib/hdKeyManager';
import {
  getInjectiveBalances,
  getInjectiveBalancesQueryKey,
  getInjectiveIbcTransferFee,
  MIN_INJECTIVE_USDC_TO_DEPOSIT,
  sendInjectiveUsdcToDydx,
} from '@/lib/injectiveTx';
import { sleep } from '@/lib/timeUtils';

import { createStoreEffect } from '../lib/createStoreEffect';
import { logBonsaiError, logBonsaiInfo } from '../logs';
import { safeSubscribeObserver } from '../rest/lib/safeSubscribe';
import { selectTxAuthorizedAccount } from '../selectors/accountTransaction';
import { selectIndexerUrl, selectParentSubaccountInfo } from '../socketSelectors';

const LOG_SOURCE = 'injectiveBalanceSweepLifecycle';

const BALANCE_POLL_INTERVAL = 30 * timeUnits.second;

// How long to wait after a failed attempt before the next one, growing with each failure in a
// row. Most attempts ask the indexer for gas sponsorship, which is rate limited and keeps
// refusing for a while once it has refused.
const RETRY_DELAYS = [
  30 * timeUnits.second,
  timeUnits.minute,
  2 * timeUnits.minute,
  5 * timeUnits.minute,
];

// After a transfer, how long to leave the balance alone: a node that has not seen the transfer
// yet still reports the USDC as being there.
const POST_SWEEP_COOLDOWN = 15 * timeUnits.second;

// Roughly how long the transfer takes to be relayed, after which the dYdX balance has changed
const IBC_RELAY_TIME = 20 * timeUnits.second;

export type InjectiveSweepAccount = {
  dydxAddress: string;
  injectiveAddress: string;
  // Signs for the Injective account, with a key the app holds
  signer: OfflineSigner;
  injectiveRpcUrl: string;
  indexerUrl: string;
};

export type InjectiveSweepDeps = {
  getInjectiveBalances: typeof getInjectiveBalances;
  requestGasSponsorship: typeof requestGasSponsorship;
  sendInjectiveUsdcToDydx: typeof sendInjectiveUsdcToDydx;
};

const defaultDeps: InjectiveSweepDeps = {
  getInjectiveBalances,
  requestGasSponsorship,
  sendInjectiveUsdcToDydx,
};

export type InjectiveSweepResult =
  | { swept: false }
  | { swept: true; amount: bigint; txHash: string; isSponsored: boolean };

/**
 * Sends all the USDC on the account's Injective address to its dYdX address over IBC, once.
 * The fee is paid by the indexer's gas sponsor unless the account holds enough INJ itself.
 *
 * Does nothing when there is less USDC than is worth sending. Throws when the transfer could
 * not be made.
 */
export async function sweepInjectiveUsdc(
  { dydxAddress, injectiveAddress, signer, injectiveRpcUrl, indexerUrl }: InjectiveSweepAccount,
  deps: InjectiveSweepDeps = defaultDeps
): Promise<InjectiveSweepResult> {
  // Read here, rather than passed in: the amount sent has to be what is there right now.
  const balances = await deps.getInjectiveBalances(injectiveRpcUrl, injectiveAddress);
  if (balances.usdc < MIN_INJECTIVE_USDC_TO_DEPOSIT) {
    return { swept: false };
  }

  let sponsorship: GasSponsorshipGrant | undefined;
  if (balances.inj < getInjectiveIbcTransferFee()) {
    if (!IS_GAS_SPONSORSHIP_ENABLED) {
      throw new Error('the Injective account does not hold enough INJ to pay for gas');
    }
    sponsorship = await deps.requestGasSponsorship({ indexerUrl, dydxAddress, injectiveAddress });
  }

  const txHash = await deps.sendInjectiveUsdcToDydx({
    rpcUrl: injectiveRpcUrl,
    signer,
    injectiveAddress,
    dydxAddress,
    amount: balances.usdc.toString(),
    // Fees are paid from the sponsor's allowance, priced to fit within it
    feeGranter: sponsorship?.granter,
    gasLimit: sponsorship && BigInt(sponsorship.gasLimit),
    gasPrice: sponsorship && BigInt(sponsorship.gasPrice),
  });

  return { swept: true, amount: balances.usdc, txHash, isSponsored: sponsorship != null };
}

/**
 * The account to send on the Injective balance of: one that is free to transact, shown with the
 * wallets the app holds for it, and whose Injective key the app can sign with unasked.
 */
const selectInjectiveSweepAccount = createAppSelector(
  [selectTxAuthorizedAccount, getLocalWalletNonce, getSelectedNetwork, selectIndexerUrl],
  (
    txAuthorizedAccount,
    localWalletNonce,
    network,
    indexerUrl
  ): InjectiveSweepAccount | undefined => {
    if (txAuthorizedAccount == null || localWalletNonce == null) {
      return undefined;
    }

    const { sourceAccount, parentSubaccountInfo } = txAuthorizedAccount;
    // A Cosmos wallet signs for its own Injective account, which means asking the user. They
    // send the balance on from the dialog instead.
    if (sourceAccount.chain === WalletNetworkType.Cosmos) {
      return undefined;
    }

    const endpoints: EndpointsConfig = ENVIRONMENT_CONFIG_MAP[network].endpoints;
    const injectiveWallet = localWalletManager.getLocalInjectiveWallet(localWalletNonce);
    if (
      parentSubaccountInfo.wallet == null ||
      injectiveWallet?.address == null ||
      injectiveWallet.offlineSigner == null ||
      !endpoints.injectiveValidator
    ) {
      return undefined;
    }

    return {
      dydxAddress: parentSubaccountInfo.wallet,
      injectiveAddress: injectiveWallet.address,
      signer: injectiveWallet.offlineSigner,
      injectiveRpcUrl: endpoints.injectiveValidator,
      indexerUrl,
    };
  },
  // The account stays the same object while it is the same account, however the state it is
  // worked out from changes, so that watching its balance is not started over.
  { memoizeOptions: { resultEqualityCheck: shallowEqual } }
);

// Withdrawals leave through the same Injective address, and what is on its way out must not be
// sent back. Worked out on each look at the balance, not memoized: it depends on the time.
const isWithdrawPassingThroughInjective = (state: RootState) =>
  selectHasNonExpiredPendingWithdraws.resultFunc(
    selectParentSubaccountInfo(state),
    getTransfersByAddress(state)
  );

const isUserSendingBalanceThemselves = (state: RootState) => {
  const activeDialog = getActiveDialog(state);
  return activeDialog != null && DialogTypes.is.InjectiveDeposit(activeDialog);
};

/**
 * @description Lifecycle for sending USDC that arrives on the user's Injective address on to
 * the dYdX chain. Deposits are bridged to Injective, and the transfer from there to dYdX is one
 * the app can sign itself, with the Injective key derived for the account. So the user is not
 * asked to: whenever there is USDC on the address, this sends it on. From the dYdX wallet it
 * reaches the trading account through the USDC rebalance lifecycle.
 *
 * While this is looking after an account, the app does not prompt the user to complete their
 * deposit. It does prompt when this cannot act for the account (Cosmos wallets, restricted
 * accounts), and when an attempt has failed, which is retried in the background all the same.
 */
export function setUpInjectiveBalanceSweepLifecycle(
  store: RootStore,
  deps: InjectiveSweepDeps = defaultDeps
) {
  // The account the app is showing, which is the only one the state below speaks for.
  let currentKey: string | undefined;
  let failedAttempts = 0;
  let notBefore = 0;
  const inFlight = new Set<string>();

  const setAutoSweepActive = (isActive: boolean) => {
    if (getIsInjectiveAutoSweepActive(store.getState()) !== isActive) {
      store.dispatch(setInjectiveAutoSweepActive(isActive));
    }
  };

  const sweep = (key: string, account: InjectiveSweepAccount) => {
    const { dydxAddress, injectiveAddress, injectiveRpcUrl } = account;
    const refetchInjectiveBalances = () =>
      appQueryClient.invalidateQueries({
        queryKey: getInjectiveBalancesQueryKey(injectiveRpcUrl, injectiveAddress),
      });

    const onSwept = (result: InjectiveSweepResult) => {
      inFlight.delete(key);
      if (!result.swept) {
        return;
      }
      logBonsaiInfo(LOG_SOURCE, 'sent USDC on Injective to dYdX', {
        dydxAddress,
        injectiveAddress,
        amount: result.amount.toString(),
        txHash: result.txHash,
        isSponsored: result.isSponsored,
      });
      if (key === currentKey) {
        failedAttempts = 0;
        notBefore = Date.now() + POST_SWEEP_COOLDOWN;
        setAutoSweepActive(true);
      }
      refetchInjectiveBalances();
      sleep(IBC_RELAY_TIME).then(() =>
        appQueryClient.invalidateQueries({
          queryKey: ['validator', 'accountBalances'],
          exact: false,
        })
      );
    };

    const onFailed = (error: unknown) => {
      inFlight.delete(key);
      logBonsaiError(LOG_SOURCE, 'failed to send USDC on Injective to dYdX', {
        error,
        dydxAddress,
        injectiveAddress,
      });
      if (key === currentKey) {
        failedAttempts += 1;
        notBefore = Date.now() + RETRY_DELAYS[Math.min(failedAttempts, RETRY_DELAYS.length) - 1]!;
        // The user can send it on from the dialog, which also tells them what is wrong.
        setAutoSweepActive(false);
      }
      refetchInjectiveBalances();
    };

    inFlight.add(key);
    // Two handlers rather than a catch: only a transfer that failed counts as a failure.
    sweepInjectiveUsdc(account, deps).then(onSwept, onFailed);
  };

  const stopWatching = createStoreEffect(store, selectInjectiveSweepAccount, (account) => {
    if (account == null) {
      currentKey = undefined;
      setAutoSweepActive(false);
      return undefined;
    }

    const { dydxAddress, injectiveAddress, injectiveRpcUrl, indexerUrl } = account;
    const key = [injectiveRpcUrl, indexerUrl, dydxAddress, injectiveAddress].join('|');
    if (key !== currentKey) {
      currentKey = key;
      failedAttempts = 0;
      notBefore = 0;
      setAutoSweepActive(true);
    }

    // The same query the app shows the balance from, so that there is one poll for both. It is
    // also read when the user comes back to the tab, which is when a deposit they made
    // elsewhere is found.
    const observer = new QueryObserver(appQueryClient, {
      queryKey: getInjectiveBalancesQueryKey(injectiveRpcUrl, injectiveAddress),
      queryFn: () => deps.getInjectiveBalances(injectiveRpcUrl, injectiveAddress),
      refetchInterval: BALANCE_POLL_INTERVAL,
      retry: false,
    });

    return safeSubscribeObserver(observer, (result) => {
      if (result.data == null || result.isFetching) {
        return;
      }

      if (result.data.usdc < MIN_INJECTIVE_USDC_TO_DEPOSIT) {
        // Nothing is waiting any more, so nothing is left for the user to do about a failure.
        if (failedAttempts > 0) {
          failedAttempts = 0;
          notBefore = 0;
          setAutoSweepActive(true);
        }
        return;
      }

      const state = store.getState();
      if (
        inFlight.has(key) ||
        Date.now() < notBefore ||
        isWithdrawPassingThroughInjective(state) ||
        isUserSendingBalanceThemselves(state)
      ) {
        return;
      }

      sweep(key, account);
    });
  });

  return () => {
    currentKey = undefined;
    stopWatching();
    setAutoSweepActive(false);
  };
}
