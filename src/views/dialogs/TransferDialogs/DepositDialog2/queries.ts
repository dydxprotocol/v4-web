import { useMemo } from 'react';

import { logBonsaiInfo } from '@/bonsai/logs';
import { BonsaiHelpers } from '@/bonsai/ontology';
import { BalanceRequest, RouteRequest, RouteResponse } from '@skip-go/client';
import { useQuery } from '@tanstack/react-query';
import { orderBy, partition } from 'lodash';
import { Chain, parseUnits } from 'viem';
import { arbitrum, injective, optimism } from 'viem/chains';

import { EVM_DEPOSIT_CHAINS } from '@/constants/chains';
import { CosmosChainId } from '@/constants/graz';
import { SOLANA_MAINNET_ID } from '@/constants/solana';
import { timeUnits } from '@/constants/time';
import {
  INJECTIVE_EVM_USDC_ADDRESS,
  TokenBalance,
  TokenForTransfer,
  USDC_ADDRESSES,
} from '@/constants/tokens';
import { WalletNetworkType } from '@/constants/wallets';

import { SkipClient, useSkipClient } from '@/hooks/transfers/skipClient';
import { useAccounts } from '@/hooks/useAccounts';
import { useAppSelectorWithArgs } from '@/hooks/useParameterizedSelector';

import { SourceAccount } from '@/state/wallet';

import { AttemptBigNumber, MustBigNumber } from '@/lib/numbers';

import { ALLOW_UNSAFE_BELOW_USD_LIMIT, MAX_ALLOWED_SLIPPAGE_PERCENT } from '../consts';
import { isNativeTokenDenom } from '../utils';

export function useBalances({ refetchInterval }: { refetchInterval?: number } = {}) {
  const { sourceAccount, injectiveAddress, osmosisAddress, neutronAddress } = useAccounts();
  const { skipClient } = useSkipClient();

  return useQuery({
    queryKey: ['balances', sourceAccount.address, injectiveAddress, osmosisAddress, neutronAddress],
    queryFn: async () => {
      return skipClient.balances(
        networkTypeToBalances(sourceAccount, injectiveAddress, osmosisAddress, neutronAddress)
      );
    },
    enabled: Boolean(sourceAccount.address && injectiveAddress && osmosisAddress && neutronAddress),
    staleTime: 5 * timeUnits.minute,
    refetchOnMount: 'always',
    refetchInterval,
  });
}

export function useDepositTokenBalances(options?: { refetchInterval?: number }) {
  const { isLoading, data } = useBalances(options);

  const [withBalances, noBalances] = useMemo(() => {
    if (!data || !data.chains) return [[], []];

    const allBalances: TokenBalance[] = Object.keys(data.chains)
      .map((chainId) => {
        const denomToBalance = data.chains?.[chainId]?.denoms;
        return denomToBalance
          ? Object.entries(denomToBalance).map(([denom, balance]) => ({
              chainId,
              amount: balance.amount,
              formattedAmount: balance.formattedAmount,
              denom,
              decimals: balance.decimals,
              valueUSD: balance.valueUsd,
            }))
          : [];
      })
      .flat()
      // TODO: log when there are no decimals? this shouldnt happen
      .filter((balance) => balance.decimals)
      .filter((balance) => !isNativeTokenDenom(balance.denom)); // No routes for native tokens to USDC.inj

    const [unsortedWithBalances, unsortedWithoutBalances] = partition(
      allBalances,
      (balance) => parseUnits(balance.amount, balance.decimals!) > 0
    );

    return [
      orderBy(unsortedWithBalances, ({ valueUSD }) => MustBigNumber(valueUSD).toNumber(), ['desc']),
      unsortedWithoutBalances,
    ];
  }, [data]);

  return { isLoading, withBalances, noBalances };
}

export function useBalance(
  chainId: string,
  tokenDenom: string
): { formatted?: string; raw?: string } {
  const { data: allBalances } = useBalances();

  return useMemo(() => {
    const balance = allBalances?.chains?.[chainId]?.denoms?.[tokenDenom];

    if (!balance?.decimals) return { formatted: undefined, raw: undefined };

    return {
      formatted: balance.formattedAmount,
      raw: balance.amount,
    };
  }, [allBalances?.chains, chainId, tokenDenom]);
}

export function getNativeEvmTokenDenom(chain: Chain) {
  // special case: chain name is OP Mainnet
  if (chain.id === optimism.id) {
    return 'optimism-native';
  }

  // special case: chain name is Arbitrum One
  if (chain.id === arbitrum.id) {
    return 'arbitrum-native';
  }

  return `${chain.name.toLowerCase()}-native`;
}

function networkTypeToBalances(
  sourceAccount: SourceAccount,
  injectiveAddress?: string,
  osmosisAddress?: string,
  neutronAddress?: string
): BalanceRequest {
  if (!sourceAccount.address) {
    throw new Error('fetching balances for undefined address');
  }

  if (sourceAccount.chain === WalletNetworkType.Evm) {
    const chainRequest = EVM_DEPOSIT_CHAINS.reduce(
      (acc, curr) => {
        acc[curr.id.toString()] = {
          address: sourceAccount.address!,
          denoms: [getNativeEvmTokenDenom(curr), USDC_ADDRESSES[curr.id]],
        };
        return acc;
      },
      {} as Required<BalanceRequest>['chains']
    );
    return { chains: chainRequest };
  }

  if (sourceAccount.chain === WalletNetworkType.Solana) {
    return {
      chains: {
        [SOLANA_MAINNET_ID]: {
          address: sourceAccount.address!,
          denoms: [USDC_ADDRESSES[SOLANA_MAINNET_ID]],
        },
      },
    };
  }

  if (sourceAccount.chain === WalletNetworkType.Cosmos) {
    if (!neutronAddress || !osmosisAddress || !injectiveAddress) {
      throw new Error('cosmos addresses not defined');
    }

    return {
      chains: {
        [CosmosChainId.Neutron]: {
          address: neutronAddress,
          denoms: [USDC_ADDRESSES[CosmosChainId.Neutron]],
        },
        [CosmosChainId.Osmosis]: {
          address: osmosisAddress,
          denoms: [USDC_ADDRESSES[CosmosChainId.Osmosis]],
        },
        [CosmosChainId.Injective]: {
          address: injectiveAddress,
          denoms: [USDC_ADDRESSES[CosmosChainId.Injective]],
        },
      },
    };
  }

  throw new Error('Fetching balances for unknown chain');
}

function undefinedIfTooMuchSlippage(res: Awaited<ReturnType<SkipClient['route']>>) {
  if (res == null) {
    return res;
  }
  const usdAmountIn = AttemptBigNumber(res.usdAmountIn);
  const usdAmountOut = AttemptBigNumber(res.usdAmountOut);
  if (
    usdAmountIn == null ||
    usdAmountOut == null ||
    (usdAmountIn.minus(usdAmountOut).div(usdAmountIn).gte(MAX_ALLOWED_SLIPPAGE_PERCENT) &&
      usdAmountIn.gte(ALLOW_UNSAFE_BELOW_USD_LIMIT))
  ) {
    logBonsaiInfo('getSkipDepositRoutes', 'manually rejected deposit route for too much slippage', {
      res,
      usdAmountIn: usdAmountIn?.toNumber(),
      usdAmountOut: usdAmountOut?.toNumber(),
    });
    return undefined;
  }
  return res;
}

async function getSkipDepositRoutes(
  skipClient: SkipClient,
  token: TokenForTransfer,
  amount: string
) {
  const routeOptions: RouteRequest = {
    sourceAssetDenom: token.denom,
    sourceAssetChainId: token.chainId,
    destAssetDenom: INJECTIVE_EVM_USDC_ADDRESS,
    destAssetChainId: injective.id.toString(),
    amountIn: parseUnits(amount, token.decimals).toString(),
    smartRelay: true,
    // TODO(deposit2.0): Manually calculate price impact by comparing USD values and warn user if difference > a certain %
    allowUnsafe: true,
    smartSwapOptions: { evmSwaps: true },
    allowMultiTx: true,
  };

  const [slow, fast] = await Promise.all([
    skipClient.route(routeOptions).then(undefinedIfTooMuchSlippage),
    skipClient.route({ ...routeOptions, goFast: true }).then(undefinedIfTooMuchSlippage),
  ]);

  return { slow, fast: fast != null && isInstantDeposit(fast) ? fast : undefined };
}

export function useDepositRoutes(token: TokenForTransfer, amount: string) {
  const { skipClient } = useSkipClient();
  const rawAmount = amount && parseUnits(amount, token.decimals);
  return useQuery({
    queryKey: ['routes', token.chainId, token.denom, amount],
    queryFn: () => getSkipDepositRoutes(skipClient, token, amount),
    enabled: Boolean(rawAmount && rawAmount > 0),
    staleTime: 1 * timeUnits.minute,
    refetchOnMount: 'always',
    placeholderData: (prev) => prev,
    retry: false,
  });
}

export function isInstantDeposit(route: RouteResponse) {
  // @ts-ignore SDK doesn't know about .goFastTransfer
  return Boolean(route.operations.find((op) => op.goFastTransfer));
}

export function useDepositDeltas({ depositAmount }: { depositAmount?: string }) {
  const depositInput = useMemo(
    () => ({
      subaccountNumber: 0,
      amount: depositAmount ?? '',
    }),
    [depositAmount]
  );

  const modifiedParentSubaccount = useAppSelectorWithArgs(
    BonsaiHelpers.forms.deposit.selectParentSubaccountSummary,
    depositInput
  );

  return modifiedParentSubaccount;
}
