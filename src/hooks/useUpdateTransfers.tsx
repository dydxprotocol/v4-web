import { useEffect, useRef } from 'react';

import { logBonsaiInfo } from '@/bonsai/logs';
import { TransactionState } from '@skip-go/client';
import { formatUnits } from 'viem';

import { AnalyticsEvents } from '@/constants/analytics';
import { USDC_DECIMALS } from '@/constants/tokens';

import { store } from '@/state/_store';
import { appQueryClient } from '@/state/appQueryClient';
import { useAppDispatch } from '@/state/appTypes';
import { isDeposit, isWithdraw, updateDeposit, updateWithdraw, Withdraw } from '@/state/transfers';
import { selectPendingTransfers } from '@/state/transfersSelectors';

import { track } from '@/lib/analytics/analytics';
import { INJECTIVE_BALANCES_QUERY_KEY } from '@/lib/injectiveTx';
import { log } from '@/lib/telemetry';

import { useSkipClient } from './transfers/skipClient';
import { useAccounts } from './useAccounts';
import { useAppSelectorWithArgs } from './useParameterizedSelector';

export function useUpdateTransfers() {
  const { dydxAddress } = useAccounts();
  const dispatch = useAppDispatch();
  const { skipClient } = useSkipClient();

  const pendingTransfers = useAppSelectorWithArgs(selectPendingTransfers, dydxAddress);
  // keep track of the transactions for which we've already started querying for statuses
  const transactionToCallback = useRef<{ [key: string]: boolean }>({});

  const getSubtransactionAndIdx = (withdraw: Withdraw) => {
    const subtransaction = withdraw.transactions.find(
      ({ status }) => status === 'pending' || status === 'idle'
    );

    const subtransactionIdx = withdraw.transactions.findIndex(
      ({ status }) => status === 'pending' || status === 'idle'
    );

    return { subtransaction, subtransactionIdx };
  };

  useEffect(() => {
    if (!dydxAddress || !pendingTransfers.length) return;

    for (let i = 0; i < pendingTransfers.length; i += 1) {
      const transfer = pendingTransfers[i]!;

      if (isDeposit(transfer)) {
        const { chainId, txHash } = transfer;
        const transferKey = `${chainId}-${txHash}`;
        if (transactionToCallback.current[transferKey]) continue;

        transactionToCallback.current[transferKey] = true;

        skipClient
          .waitForTransaction({
            chainId,
            txHash,
            async onTransactionTracked(txInfo) {
              if (!txInfo.explorerLink) return;
              dispatch(
                updateDeposit({
                  dydxAddress,
                  deposit: { txHash, chainId, explorerLink: txInfo.explorerLink },
                })
              );
            },
          })
          .then((response) => {
            // Assume the final asset transfer is always USDC
            const finalAmount = response.transferAssetRelease?.amount
              ? formatUnits(BigInt(response.transferAssetRelease.amount), USDC_DECIMALS)
              : undefined;

            const status = handleResponseStatus(response.status);
            const { token, ...rest } = transfer;

            dispatch(
              updateDeposit({
                dydxAddress,
                deposit: { txHash, chainId, finalAmountUsd: finalAmount, status },
              })
            );

            if (status === 'success') {
              logBonsaiInfo('useUpdateTransfers', 'deposit finalized', {
                ...rest,
                tokenInChainId: token.chainId,
                tokenInDenom: token.denom,
                status,
                finalAmountUsd: finalAmount,
              });
              track(
                AnalyticsEvents.DepositFinalized({
                  ...rest,
                  tokenInChainId: token.chainId,
                  tokenInDenom: token.denom,
                  status,
                  finalAmountUsd: finalAmount,
                })
              );

              appQueryClient.invalidateQueries({
                queryKey: ['validator', 'accountBalances'],
                exact: false,
              });
              // The deposit has arrived on Injective, from where it is sent on to dYdX
              appQueryClient.invalidateQueries({ queryKey: [INJECTIVE_BALANCES_QUERY_KEY] });
            }
          })
          .catch((error) => {
            log('useUpdateTransfers/deposit', error);
          });
      }

      if (isWithdraw(transfer)) {
        const { transactions } = transfer;
        const hasError = transactions.some((tx) => tx.status === 'error');

        if (!hasError) {
          const { subtransaction: trackedSubtransaction } = getSubtransactionAndIdx(transfer);
          const originSubtransaction = transfer.transactions[0];
          const isTrackingOrigin = trackedSubtransaction != null && !trackedSubtransaction.txHash;
          const target = isTrackingOrigin ? originSubtransaction : trackedSubtransaction;

          if (trackedSubtransaction && target?.txHash) {
            const chainId = target.chainId;
            const txHash = target.txHash;
            const transferKey = `${chainId}-${txHash}`;
            if (transactionToCallback.current[transferKey]) continue;

            transactionToCallback.current[transferKey] = true;

            skipClient
              .waitForTransaction({
                chainId,
                txHash,
                async onTransactionTracked(txInfo) {
                  if (!txInfo.explorerLink) return;
                  const subTransactions = transfer.transactions.map((t) => {
                    if (t.txHash === txInfo.txHash) {
                      return {
                        ...t,
                        explorerLink: txInfo.explorerLink,
                      };
                    }

                    return t;
                  });

                  dispatch(
                    updateWithdraw({
                      dydxAddress,
                      withdraw: { id: transfer.id, transactions: subTransactions },
                    })
                  );
                },
              })
              .then((response) => {
                const latestTransfer =
                  store
                    .getState()
                    .transfers.transfersByDydxAddress[
                      dydxAddress
                    ]?.find((t): t is Withdraw => isWithdraw(t) && t.id === transfer.id) ??
                  transfer;

                const { subtransaction, subtransactionIdx } =
                  getSubtransactionAndIdx(latestTransfer);

                // Assume the final asset transfer is always USDC
                const finalAmount = response.transferAssetRelease?.amount
                  ? formatUnits(BigInt(response.transferAssetRelease.amount), USDC_DECIMALS)
                  : undefined;

                const currentTransactionStatus = handleResponseStatus(response.status);
                const currentTransactionError = currentTransactionStatus === 'error';
                const isRouteComplete =
                  currentTransactionStatus === 'success' &&
                  response.transferAssetRelease?.released === true;

                if (!subtransaction) {
                  throw new Error('No subtransaction found');
                }

                let transactionsCopy = [...latestTransfer.transactions];

                if (isRouteComplete) {
                  // Skip has released the asset at the destination, so every hop has succeeded
                  transactionsCopy = transactionsCopy.map((tx) =>
                    tx.status === 'pending' || tx.status === 'idle'
                      ? { ...tx, status: 'success' as const }
                      : tx
                  );
                } else if (!isTrackingOrigin || currentTransactionError) {
                  transactionsCopy[subtransactionIdx] = {
                    ...subtransaction,
                    status: currentTransactionStatus,
                  };
                }

                const hasPending = transactionsCopy.some(
                  (tx) => tx.status === 'pending' || tx.status === 'idle'
                );

                const status = currentTransactionError
                  ? 'error'
                  : hasPending
                    ? 'pending'
                    : 'success';

                dispatch(
                  updateWithdraw({
                    dydxAddress,
                    withdraw: {
                      ...latestTransfer,
                      transactions: transactionsCopy,
                      finalAmountUsd: finalAmount,
                      transferAssetRelease: response.transferAssetRelease,
                      status,
                    },
                  })
                );

                if (status === 'success') {
                  logBonsaiInfo('useUpdateTransfers', 'withdraw finalized', {
                    ...latestTransfer,
                    finalAmountUsd: finalAmount,
                    status,
                    transferAssetRelease: response.transferAssetRelease,
                  });
                  track(
                    AnalyticsEvents.WithdrawFinalized({
                      ...latestTransfer,
                      finalAmountUsd: finalAmount,
                      status,
                      transferAssetRelease: response.transferAssetRelease,
                    })
                  );

                  appQueryClient.invalidateQueries({
                    queryKey: ['validator', 'accountBalances'],
                    exact: false,
                  });
                }
              })
              .catch((error) => {
                log('useUpdateTransfers/withdraw', error);
              });
          }
        }
      }
    }
  }, [dydxAddress, pendingTransfers, skipClient, dispatch]);
}

function handleResponseStatus(status: TransactionState | string | undefined) {
  switch (status) {
    case 'STATE_ABANDONED':
    case 'STATE_COMPLETED_ERROR':
    case 'STATE_PENDING_ERROR':
    case 'STATE_UNKNOWN':
      return 'error';
    case 'STATE_COMPLETED':
    case 'STATE_COMPLETED_SUCCESS':
      return 'success';
    default:
      return 'pending';
  }
}
