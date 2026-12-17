import { useEffect, useRef, useState } from 'react';

import { BonsaiCore } from '@/bonsai/ontology';
import BigNumber from 'bignumber.js';
import { formatUnits } from 'viem';

import { AlertType } from '@/constants/alerts';
import {
  ARCUS_MIGRATION_MAX_USDC,
  ARCUS_MIGRATION_MIN_USDC,
  ARCUS_MIGRATION_ROUTE_TOKEN,
} from '@/constants/arcusMigration';
import { ButtonAction } from '@/constants/buttons';
import { STRING_KEYS } from '@/constants/localization';
import { USD_DECIMALS } from '@/constants/numbers';
import { USDC_DECIMALS } from '@/constants/tokens';

import { useDebounce } from '@/hooks/useDebounce';
import { useStringGetter } from '@/hooks/useStringGetter';

import { AlertMessage } from '@/components/AlertMessage';
import { Button } from '@/components/Button';
import { Details } from '@/components/Details';
import { DiffOutput } from '@/components/DiffOutput';
import { Output, OutputType } from '@/components/Output';

import { useAppSelector } from '@/state/appTypes';
import { Withdraw, WithdrawSubtransaction } from '@/state/transfers';

import { ARCUS_MIGRATION_ERROR_MESSAGES } from '@/lib/arcusMigration/errors';
import { ArcusMigrationStep } from '@/lib/arcusMigration/migrate';
import { AttemptBigNumber } from '@/lib/numbers';
import { log } from '@/lib/telemetry';
import { orEmptyObj } from '@/lib/typeUtils';
import { truncateAddress } from '@/lib/wallet';

import { AmountInput, getMaxWithdrawAmount } from '../TransferDialogs/WithdrawDialog2/AmountInput';
import {
  useWithdrawalDeltas,
  useWithdrawalRoutes,
} from '../TransferDialogs/WithdrawDialog2/queries';
import { useProtocolWithdrawalValidation } from '../TransferDialogs/WithdrawDialog2/withdrawHooks';
import { useArcusMigrationStep } from './arcusMigrationHooks';

const STEP_LABELS: Record<ArcusMigrationStep, string> = {
  linking: 'Linking your account…',
  preparing: 'Preparing your Arcus deposit…',
  transferring: 'Sending…',
};

const formatUsdc = (amount: number) => amount.toLocaleString('en-US');

// Why an amount cannot be migrated in one transfer, if it cannot
function getAmountLimitError(amount: BigNumber | undefined) {
  if (amount == null || amount.lte(0)) return undefined;
  if (amount.lt(ARCUS_MIGRATION_MIN_USDC)) {
    return `The minimum to migrate is ${formatUsdc(ARCUS_MIGRATION_MIN_USDC)} USDC.`;
  }
  if (amount.gt(ARCUS_MIGRATION_MAX_USDC)) {
    return `You can migrate up to ${formatUsdc(ARCUS_MIGRATION_MAX_USDC)} USDC at a time. Move a larger balance in more than one transfer.`;
  }
  return undefined;
}

export const ArcusMigrationForm = ({
  arcusAddress,
  onWithdraw,
  onWithdrawBroadcastUpdate,
}: {
  arcusAddress: string;
  onWithdraw: (withdraw: Withdraw) => void;
  onWithdrawBroadcastUpdate: (withdrawId: string, subtransaction: WithdrawSubtransaction) => void;
}) => {
  const stringGetter = useStringGetter();
  const [amount, setAmount] = useState('');
  const debouncedAmount = useDebounce(amount);

  const { freeCollateral, equity } = orEmptyObj(
    useAppSelector(BonsaiCore.account.parentSubaccountSummary.data)
  );

  // Start from everything that can be moved, so that migrating is one click. Only once: after
  // that the amount is the user's.
  const hasPrefilledAmount = useRef(false);
  useEffect(() => {
    if (hasPrefilledAmount.current) return;
    const max = getMaxWithdrawAmount(freeCollateral, equity);
    if (max == null) return;
    hasPrefilledAmount.current = true;
    const prefill = BigNumber.min(max, ARCUS_MIGRATION_MAX_USDC).decimalPlaces(
      USD_DECIMALS,
      BigNumber.ROUND_DOWN
    );
    if (prefill.gt(0)) setAmount(prefill.toString());
  }, [freeCollateral, equity]);

  const amountLimitError = getAmountLimitError(AttemptBigNumber(debouncedAmount));

  const {
    data: routes,
    isFetching,
    error: routeError,
  } = useWithdrawalRoutes({
    token: ARCUS_MIGRATION_ROUTE_TOKEN,
    // No quote for an amount that cannot be sent
    amount: amountLimitError ? '' : debouncedAmount,
    // Only for the quote. The transfer goes to the deposit address fetched when it is sent.
    destinationAddress: arcusAddress,
  });
  // The standard route: one dYdX transaction, relayed to Arbitrum for a small fixed fee
  const selectedRoute = amountLimitError ? undefined : routes?.slow;

  useEffect(() => {
    if (routeError) log('ArcusMigrationForm/useWithdrawalRoutes', routeError);
  }, [routeError]);

  const { freeCollateral: updatedFreeCollateral, marginUsage: updatedMarginUsage } = orEmptyObj(
    useWithdrawalDeltas({ withdrawAmount: debouncedAmount })
  );

  const withdrawalError = useProtocolWithdrawalValidation({
    freeCollateral,
    updatedMarginUsage,
    withdrawAmount: debouncedAmount,
    selectedRoute,
  });

  const { migrate, step, errorCode, transferErrorMessage } = useArcusMigrationStep({
    withdrawRoute: selectedRoute,
    amountUsdc: debouncedAmount,
    onWithdraw,
    onWithdrawBroadcastUpdate,
  });

  const isMigrating = step != null;
  const inputError = amountLimitError ?? withdrawalError;
  const isDisabled =
    !selectedRoute || amount === '' || inputError != null || debouncedAmount !== amount;

  const amountSent = formatUnits(BigInt(selectedRoute?.amountOut ?? '0'), USDC_DECIMALS);

  const failureMessage =
    errorCode == null
      ? undefined
      : errorCode === 'transfer_failed' && transferErrorMessage
        ? transferErrorMessage
        : ARCUS_MIGRATION_ERROR_MESSAGES[errorCode];

  return (
    <div tw="flex h-full min-h-10 flex-col gap-1">
      <div tw="text-color-text-0">
        Move USDC from your dYdX account into your Arcus perps account. Your dYdX trading history
        gives this wallet access to Arcus.
      </div>

      <div tw="flex items-center justify-between rounded-0.75 border border-solid border-color-border bg-color-layer-4 px-1.25 py-0.75 text-small">
        <span tw="text-color-text-0">Arcus account</span>
        <span tw="text-color-text-2" title={arcusAddress}>
          {truncateAddress(arcusAddress, '0x')} (this wallet)
        </span>
      </div>

      <AmountInput value={amount} onChange={setAmount} />

      {inputError && <AlertMessage type={AlertType.Error}>{inputError}</AlertMessage>}
      {routeError && !inputError && (
        <AlertMessage type={AlertType.Error}>
          Could not get a quote for this transfer. Try a different amount.
        </AlertMessage>
      )}
      {failureMessage && !isMigrating && (
        <AlertMessage type={AlertType.Error}>{failureMessage}</AlertMessage>
      )}

      <div tw="flexColumn mt-auto gap-0.5">
        {selectedRoute && (
          <Details
            tw="font-small-book"
            items={[
              {
                key: 'sent',
                label: 'Sent to Arcus',
                value: (
                  <Output
                    tw="inline"
                    type={OutputType.Fiat}
                    isLoading={isFetching}
                    value={amountSent}
                    slotRight=" USDC"
                  />
                ),
              },
              {
                key: 'freeCollateral',
                label: stringGetter({ key: STRING_KEYS.FREE_COLLATERAL }),
                value: (
                  <DiffOutput
                    withDiff={!freeCollateral?.eq(updatedFreeCollateral ?? 0) && !isFetching}
                    hasInvalidNewValue={updatedFreeCollateral?.lt(0)}
                    type={OutputType.Fiat}
                    value={freeCollateral}
                    newValue={updatedFreeCollateral}
                  />
                ),
              },
            ]}
          />
        )}

        <div tw="text-color-text-0 font-mini-book">
          Arcus converts the USDC to USDG when it arrives, so the amount credited will differ
          slightly. Expect it to take a few minutes. Only free collateral can be moved: close
          positions first to move more.
        </div>

        <Button
          tw="w-full"
          state={{ isLoading: isMigrating || isFetching, isDisabled }}
          onClick={() => {
            if (isDisabled || isMigrating) return;
            migrate();
          }}
          action={ButtonAction.Primary}
        >
          {step != null ? STEP_LABELS[step] : 'Migrate to Arcus'}
        </Button>
      </div>
    </div>
  );
};
