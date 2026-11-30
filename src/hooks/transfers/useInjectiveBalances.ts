import { useQuery } from '@tanstack/react-query';
import { formatUnits } from 'viem';

import { timeUnits } from '@/constants/time';
import { USDC_DECIMALS } from '@/constants/tokens';

import { useAccounts } from '@/hooks/useAccounts';
import { useEndpointsConfig } from '@/hooks/useEndpointsConfig';

import { useAppSelector } from '@/state/appTypes';
import { getIsInjectiveAutoSweepActive } from '@/state/walletSelectors';

import {
  getInjectiveBalances,
  getInjectiveBalancesQueryKey,
  MIN_INJECTIVE_USDC_TO_DEPOSIT,
} from '@/lib/injectiveTx';

const REFETCH_INTERVAL = 30 * timeUnits.second;

export function useInjectiveBalances() {
  const { injectiveAddress } = useAccounts();
  const { injectiveValidator } = useEndpointsConfig();
  const isAutoSweepActive = useAppSelector(getIsInjectiveAutoSweepActive);

  const query = useQuery({
    queryKey: getInjectiveBalancesQueryKey(injectiveValidator, injectiveAddress),
    enabled: Boolean(injectiveAddress && injectiveValidator),
    queryFn: () => getInjectiveBalances(injectiveValidator, injectiveAddress!),
    refetchInterval: REFETCH_INTERVAL,
    refetchOnWindowFocus: false,
  });

  const usdc = query.data?.usdc;
  const hasPendingInjectiveDeposit = usdc != null && usdc >= MIN_INJECTIVE_USDC_TO_DEPOSIT;

  return {
    ...query,
    injectiveAddress,
    usdc,
    usdcAmount: usdc != null ? formatUnits(usdc, USDC_DECIMALS) : undefined,
    inj: query.data?.inj,
    hasPendingInjectiveDeposit,
    // Whether to ask the user to send it on to dYdX, which the app otherwise does for them
    shouldPromptInjectiveDeposit: hasPendingInjectiveDeposit && !isAutoSweepActive,
  };
}
