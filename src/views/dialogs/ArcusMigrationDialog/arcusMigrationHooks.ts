import { useCallback, useMemo, useState } from 'react';

import { logBonsaiError, logBonsaiInfo } from '@/bonsai/logs';
import { RouteResponse } from '@skip-go/client';

import { AnalyticsEvents } from '@/constants/analytics';
import { ARCUS_MIGRATION_CONFIG } from '@/constants/arcusMigration';

import {
  useArcusMigrationAccount,
  useArcusMigrationEligibility,
} from '@/hooks/arcusMigration/useArcusMigration';

import { getSelectedDydxChainId } from '@/state/appSelectors';
import { useAppSelector } from '@/state/appTypes';
import { Withdraw, WithdrawSubtransaction } from '@/state/transfers';
import { getHdKeyNonce } from '@/state/walletSelectors';

import { track } from '@/lib/analytics/analytics';
import { ArcusMigrationErrorCode } from '@/lib/arcusMigration/errors';
import { ArcusMigrationStep, runArcusMigration } from '@/lib/arcusMigration/migrate';
import { hdKeyManager } from '@/lib/hdKeyManager';

import { useWithdrawStep } from '../TransferDialogs/WithdrawDialog2/withdrawHooks';

const noop = () => {};

/**
 * Runs a migration to Arcus for the connected account: see `runArcusMigration` for the steps.
 * The withdrawal at the end is the ordinary withdrawal of `withdrawRoute`, sent to the Arcus
 * deposit address and tracked like any other.
 */
export function useArcusMigrationStep({
  withdrawRoute,
  amountUsdc,
  onWithdraw,
  onWithdrawBroadcastUpdate,
}: {
  withdrawRoute?: RouteResponse;
  amountUsdc: string;
  // Called once the withdrawal has been broadcast, with the record that tracks it
  onWithdraw: (withdraw: Withdraw) => void;
  onWithdrawBroadcastUpdate: (withdrawId: string, subtransaction: WithdrawSubtransaction) => void;
}) {
  const { dydxAddress, arcusAddress } = useArcusMigrationAccount();
  const hdKeyNonce = useAppSelector(getHdKeyNonce);
  const chainId = useAppSelector(getSelectedDydxChainId);
  const { data: eligibility } = useArcusMigrationEligibility();

  const [step, setStep] = useState<ArcusMigrationStep>();
  const [errorCode, setErrorCode] = useState<ArcusMigrationErrorCode>();
  const [transferErrorMessage, setTransferErrorMessage] = useState<string>();

  // The route is quoted against the Arcus address so that it can be shown before the deposit
  // address exists. The address the withdrawal is actually sent to is passed when it is sent.
  const { executeWithdraw } = useWithdrawStep({
    destinationAddress: arcusAddress ?? '',
    withdrawRoute,
    onWithdraw,
    onWithdrawBroadcastUpdate,
    // Nothing to do when it is signed: the form stays up until the withdrawal is broadcast, so
    // that a broadcast that fails is reported there rather than as a transfer in progress
    onWithdrawSigned: noop,
  });

  const migrate = useCallback(async () => {
    setErrorCode(undefined);
    setTransferErrorMessage(undefined);
    track(AnalyticsEvents.ArcusMigrationInitiated({ amountUsdc }));

    const hdkey =
      dydxAddress != null && hdKeyNonce != null
        ? hdKeyManager.getHdkey(dydxAddress, hdKeyNonce)
        : undefined;

    const outcome = await runArcusMigration({
      apiUrl: ARCUS_MIGRATION_CONFIG.apiUrl,
      funApiKey: ARCUS_MIGRATION_CONFIG.funApiKey,
      dydxAddress,
      arcusAddress,
      chainId,
      privateKey: hdkey?.privateKey,
      isEligible: eligibility?.eligible,
      executeWithdraw,
      onStep: setStep,
      onLinked: (link) => {
        logBonsaiInfo('useArcusMigrationStep', 'linked dYdX account to Arcus', {
          dydxAddress,
          arcusAddress,
          accessGranted: link.accessGranted,
          alreadyHadAccess: link.alreadyHadAccess,
        });
        track(
          AnalyticsEvents.ArcusMigrationLinked({
            accessGranted: link.accessGranted,
            alreadyHadAccess: link.alreadyHadAccess,
          })
        );
      },
    });
    setStep(undefined);

    if (!outcome.success) {
      logBonsaiError('useArcusMigrationStep', 'migration to Arcus failed', {
        error: outcome.error,
        step: outcome.step,
        code: outcome.code,
        dydxAddress,
        arcusAddress,
      });
      track(AnalyticsEvents.ArcusMigrationError({ step: outcome.step, code: outcome.code }));
      setErrorCode(outcome.code);
      setTransferErrorMessage(outcome.transferErrorMessage);
    }
    return outcome.success;
  }, [
    amountUsdc,
    arcusAddress,
    chainId,
    dydxAddress,
    eligibility?.eligible,
    executeWithdraw,
    hdKeyNonce,
  ]);

  return useMemo(
    () => ({
      migrate,
      // The step in progress, or undefined when idle
      step,
      errorCode,
      // Set with errorCode 'transfer_failed' when the withdrawal itself reported why it failed
      transferErrorMessage,
    }),
    [errorCode, migrate, step, transferErrorMessage]
  );
}
