import { useCallback, useMemo, useState } from 'react';

import { logBonsaiError, logBonsaiInfo } from '@/bonsai/logs';
import { TYPE_URL_MSG_WITHDRAW_FROM_SUBACCOUNT } from '@dydxprotocol/v4-client-js';
import { RouteResponse, UserAddress } from '@skip-go/client';
import BigNumber from 'bignumber.js';
import { initial } from 'lodash';

import { AnalyticsEvents } from '@/constants/analytics';
import { getInjectiveChainId } from '@/constants/graz';
import { STRING_KEYS } from '@/constants/localization';
import { TOKEN_DECIMALS, USD_DECIMALS } from '@/constants/numbers';
import { USDC_ASSET_ID } from '@/constants/tokens';

import { useSkipClient } from '@/hooks/transfers/skipClient';
import { useAccounts } from '@/hooks/useAccounts';
import { useLocaleSeparators } from '@/hooks/useLocaleSeparators';
import { useStringGetter } from '@/hooks/useStringGetter';
import { useWithdrawalInfo } from '@/hooks/useWithdrawalInfo';

import { formatNumberOutput, OutputType } from '@/components/Output';

import { useAppDispatch, useAppSelector } from '@/state/appTypes';
import { getSelectedLocale } from '@/state/localizationSelectors';
import {
  ArcusMigrationInfo,
  updateWithdraw,
  Withdraw,
  WithdrawSubtransaction,
} from '@/state/transfers';

import { track } from '@/lib/analytics/analytics';
import { AttemptBigNumber } from '@/lib/numbers';

import { DYDX_DEPOSIT_CHAIN } from '../consts';
import {
  getSkipExplorerLink,
  getUserAddressesForRoute,
  isInstantTransfer,
  isValidWithdrawalAddress,
  parseWithdrawError,
} from '../utils';

export function useWithdrawStep({
  destinationAddress,
  withdrawRoute,
  onWithdraw,
  onWithdrawBroadcastUpdate,
  onWithdrawSigned,
}: {
  destinationAddress: string;
  withdrawRoute?: RouteResponse;
  onWithdraw: (withdraw: Withdraw) => void;
  onWithdrawBroadcastUpdate: (withdrawId: string, subtransaction: WithdrawSubtransaction) => void;
  onWithdrawSigned: (withdrawId: string) => void;
}) {
  const stringGetter = useStringGetter();
  const dispatch = useAppDispatch();
  const { skipClient } = useSkipClient();
  const {
    dydxAddress,
    localDydxWallet,
    localInjectiveWallet,
    nobleAddress,
    injectiveAddress,
    osmosisAddress,
    neutronAddress,
    sourceAccount,
  } = useAccounts();
  const [isLoading, setIsLoading] = useState(false);

  const getUserAddresses = useCallback(
    (destination: string): UserAddress[] | undefined => {
      const lastChainId = withdrawRoute?.requiredChainAddresses.at(-1);

      if (
        destination.trim() === '' ||
        dydxAddress == null ||
        withdrawRoute == null ||
        lastChainId == null ||
        !isValidWithdrawalAddress(destination, lastChainId)
      ) {
        return undefined;
      }

      return getUserAddressesForRoute(
        withdrawRoute,
        sourceAccount,
        nobleAddress,
        injectiveAddress,
        dydxAddress,
        osmosisAddress,
        neutronAddress,
        destination
      );
    },
    [
      dydxAddress,
      neutronAddress,
      nobleAddress,
      injectiveAddress,
      osmosisAddress,
      sourceAccount,
      withdrawRoute,
    ]
  );

  const userAddresses: UserAddress[] | undefined = useMemo(
    () => getUserAddresses(destinationAddress),
    [getUserAddresses, destinationAddress]
  );

  const getCosmosSigner = useCallback(
    async (chainID: string) => {
      if (chainID === getInjectiveChainId()) {
        if (!localInjectiveWallet?.offlineSigner) {
          throw new Error('No local injectivewallet offline signer. Cannot submit tx');
        }
        return localInjectiveWallet.offlineSigner;
      }

      if (!localDydxWallet?.offlineSigner)
        throw new Error('No local dydxwallet offline signer. Cannot submit tx');

      return localDydxWallet.offlineSigner;
    },
    [localDydxWallet, localInjectiveWallet]
  );

  /**
   * Signs and sends the withdrawal. With no options it goes to the hook's `destinationAddress`.
   *
   * `options.destinationAddress` sends it to that address instead, for a destination that is
   * only known at the moment of sending. `options.arcusMigration` is recorded on the withdrawal.
   */
  const executeWithdraw = async (options?: {
    destinationAddress?: string;
    arcusMigration?: ArcusMigrationInfo;
  }) => {
    try {
      setIsLoading(true);
      const routeUserAddresses =
        options?.destinationAddress != null
          ? getUserAddresses(options.destinationAddress)
          : userAddresses;
      if (!withdrawRoute) throw new Error('No route found');
      if (!routeUserAddresses) throw new Error('No user addresses found');
      if (!localDydxWallet || !localInjectiveWallet || !dydxAddress) {
        throw new Error('No local wallets found');
      }

      const withdrawId = `withdraw-${crypto.randomUUID()}`;
      // The explorer link can update before the withdraw is created on the first broadcast
      let isWithdrawCreated = false;
      let skipExplorerLink: string | undefined;

      logBonsaiInfo('withdrawHooks', 'withdraw initiated', {
        withdrawId,
        withdrawRoute,
      });

      await skipClient.executeRoute({
        getCosmosSigner,
        route: withdrawRoute,
        userAddresses: routeUserAddresses,
        appendCosmosMsgs: {
          [withdrawRoute.sourceAssetChainId]: [
            {
              msg: JSON.stringify({
                sender: {
                  owner: dydxAddress,
                  number: 0,
                },
                recipient: dydxAddress,
                assetId: USDC_ASSET_ID,
                quantums: withdrawRoute.amountIn,
              }),
              msgTypeUrl: TYPE_URL_MSG_WITHDRAW_FROM_SUBACCOUNT,
            },
          ],
        },
        onTransactionSigned: async () => {
          onWithdrawSigned(withdrawId);
        },
        onRouteStatusUpdated: (routeDetails) => {
          skipExplorerLink = getSkipExplorerLink(routeDetails);
          if (!isWithdrawCreated) return;
          dispatch(updateWithdraw({ dydxAddress, withdraw: { id: withdrawId, skipExplorerLink } }));
        },
        onTransactionBroadcast: async ({ txHash, chainId }) => {
          // First Broadcast will always originate from v4 chain
          if (chainId === DYDX_DEPOSIT_CHAIN) {
            // Create subtransactions for each chain in the withdrawRoute excluding the last chain. Only the v4 chain will have a txHash at this point
            const subtransactions: WithdrawSubtransaction[] = initial(
              withdrawRoute.requiredChainAddresses
            ).map((chainIdInner) => ({
              chainId: chainIdInner,
              txHash: chainIdInner === chainId ? txHash : undefined,
              status: chainIdInner === chainId ? ('pending' as const) : ('idle' as const),
            }));

            const baseWithdraw: Withdraw = {
              id: withdrawId,
              transactions: subtransactions,
              type: 'withdraw' as const,
              status: 'pending' as const,
              destinationChainId: withdrawRoute.destAssetChainId,
              estimatedAmountUsd: withdrawRoute.usdAmountOut ?? '',
              isInstantWithdraw: isInstantTransfer(withdrawRoute),
              transferAssetRelease: null,
              txHash,
              skipExplorerLink,
              ...(options?.arcusMigration && { arcusMigration: options.arcusMigration }),
            };
            logBonsaiInfo('withdrawHooks', 'withdraw tx submitted', {
              withdrawId,
              txHash,
              chainId,
              withdrawRoute,
            });
            track(AnalyticsEvents.WithdrawSubmitted(baseWithdraw));
            onWithdraw(baseWithdraw);
            isWithdrawCreated = true;
          } else {
            logBonsaiInfo('withdrawHooks', 'additional withdraw tx submitted', {
              withdrawId,
              txHash,
              chainId,
              withdrawRoute,
            });
            // Update the subtransaction with the txHash
            const subtransaction: WithdrawSubtransaction = {
              chainId,
              txHash,
              status: 'pending' as const,
            };

            onWithdrawBroadcastUpdate(withdrawId, subtransaction);
          }
        },
      });
      return {
        success: true,
      };
    } catch (error) {
      track(AnalyticsEvents.WithdrawError({ error: error.message }));
      logBonsaiError('withdrawHooks', 'error executing Skip Go Withdraw Route', {
        error,
        route: withdrawRoute,
      });

      return {
        success: false,
        errorMessage: stringGetter({
          key: parseWithdrawError(error, STRING_KEYS.WITHDRAWAL_FAILED_TRY_AGAIN),
        }),
      };
    } finally {
      setIsLoading(false);
    }
  };

  return {
    executeWithdraw,
    isLoading,
  };
}

const MAX_SAFE_MARGIN_USAGE_POST_WITHDRAW = 0.98;
const CCTP_WITHDRAWAL_LIMIT = 1_000_000;

export function useProtocolWithdrawalValidation({
  freeCollateral,
  updatedMarginUsage,
  withdrawAmount,
  selectedRoute,
}: {
  freeCollateral?: BigNumber;
  updatedMarginUsage?: BigNumber | null;
  withdrawAmount: string;
  selectedRoute?: RouteResponse;
}): string | undefined {
  const stringGetter = useStringGetter();
  const selectedLocale = useAppSelector(getSelectedLocale);
  const { decimal: decimalSeparator, group: groupSeparator } = useLocaleSeparators();
  const { usdcWithdrawalCapacity } = useWithdrawalInfo({ transferType: 'withdrawal' });
  const withdrawAmountBN = AttemptBigNumber(withdrawAmount);

  if (
    withdrawAmountBN == null ||
    withdrawAmount === '' ||
    withdrawAmountBN.lte(0) ||
    !selectedRoute
  ) {
    return undefined;
  }

  if (freeCollateral && withdrawAmountBN.gt(freeCollateral)) {
    return stringGetter({ key: STRING_KEYS.WITHDRAW_MORE_THAN_FREE });
  }

  if (updatedMarginUsage && updatedMarginUsage.gt(MAX_SAFE_MARGIN_USAGE_POST_WITHDRAW)) {
    return stringGetter({ key: STRING_KEYS.WITHDRAW_MORE_THAN_FREE });
  }

  // temp: no withdrawals over $1M because the skip route is horrible
  if (withdrawAmountBN.gt(CCTP_WITHDRAWAL_LIMIT)) {
    return stringGetter({
      key: STRING_KEYS.WITHDRAWAL_LIMIT_OVER,
      params: {
        USDC_LIMIT: formatNumberOutput(CCTP_WITHDRAWAL_LIMIT, OutputType.Number, {
          decimalSeparator,
          groupSeparator,
          selectedLocale,
          fractionDigits: USD_DECIMALS,
        }),
      },
    });
  }

  if (usdcWithdrawalCapacity.gt(0) && withdrawAmountBN.gt(usdcWithdrawalCapacity)) {
    // WithdrawalGating
    return stringGetter({
      key: STRING_KEYS.WITHDRAWAL_LIMIT_OVER,
      params: {
        USDC_LIMIT: formatNumberOutput(usdcWithdrawalCapacity, OutputType.Number, {
          decimalSeparator,
          groupSeparator,
          selectedLocale,
          fractionDigits: TOKEN_DECIMALS,
        }),
      },
    });
  }

  return undefined;
}
