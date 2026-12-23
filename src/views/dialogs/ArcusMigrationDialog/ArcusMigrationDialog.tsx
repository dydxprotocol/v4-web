import { useState } from 'react';

import styled from 'styled-components';

import { AlertType } from '@/constants/alerts';
import { IS_ARCUS_MIGRATION_CONFIGURED } from '@/constants/arcusMigration';
import { ButtonAction } from '@/constants/buttons';
import { ArcusMigrationDialogProps, DialogProps, DialogTypes } from '@/constants/dialogs';
import { STRING_KEYS } from '@/constants/localization';

import {
  useArcusMigrationAccount,
  useArcusMigrationEligibility,
} from '@/hooks/arcusMigration/useArcusMigration';
import { useBreakpoints } from '@/hooks/useBreakpoints';
import { useAppSelectorWithArgs } from '@/hooks/useParameterizedSelector';
import { useStringGetter } from '@/hooks/useStringGetter';

import { AlertMessage } from '@/components/AlertMessage';
import { Button } from '@/components/Button';
import { Dialog, DialogPlacement } from '@/components/Dialog';
import { LoadingSpace } from '@/components/Loading/LoadingSpinner';

import { useAppDispatch } from '@/state/appTypes';
import { forceOpenDialog } from '@/state/dialogs';
import {
  addWithdraw,
  onWithdrawBroadcast,
  Withdraw,
  WithdrawSubtransaction,
} from '@/state/transfers';
import { selectLatestArcusMigration } from '@/state/transfersSelectors';

import { ARCUS_MIGRATION_ERROR_MESSAGES } from '@/lib/arcusMigration/errors';

import { ArcusMigrationForm } from './ArcusMigrationForm';
import { ArcusMigrationStatus } from './ArcusMigrationStatus';

/**
 * Moves the user's free collateral to their Arcus perps account: links their dYdX account to
 * their Arcus address (which gives it access to Arcus), then withdraws to an address that
 * forwards the funds there.
 */
export const ArcusMigrationDialog = ({ setIsOpen }: DialogProps<ArcusMigrationDialogProps>) => {
  const stringGetter = useStringGetter();
  const dispatch = useAppDispatch();
  const { isMobile } = useBreakpoints();
  const { dydxAddress, arcusAddress } = useArcusMigrationAccount();
  const eligibility = useArcusMigrationEligibility();

  // Reopening the dialog while a transfer is still on its way shows that transfer
  const latestMigration = useAppSelectorWithArgs(selectLatestArcusMigration, dydxAddress);
  const [currentWithdrawId, setCurrentWithdrawId] = useState<string | undefined>(() =>
    latestMigration?.status === 'pending' ? latestMigration.id : undefined
  );

  // The withdrawal has been broadcast: record it, and show its progress from here on
  const onWithdraw = (withdraw: Withdraw) => {
    if (!dydxAddress) return;
    dispatch(addWithdraw({ withdraw, dydxAddress }));
    setCurrentWithdrawId(withdraw.id);
  };

  const onWithdrawBroadcastUpdate = (
    withdrawId: string,
    subtransaction: WithdrawSubtransaction
  ) => {
    if (!dydxAddress) return;
    dispatch(onWithdrawBroadcast({ dydxAddress, withdrawId, subtransaction }));
  };

  const withdrawInstead = (
    <Button
      action={ButtonAction.Primary}
      onClick={() => dispatch(forceOpenDialog(DialogTypes.Withdraw2({})))}
    >
      {stringGetter({ key: STRING_KEYS.WITHDRAW })}
    </Button>
  );

  const content = (() => {
    if (currentWithdrawId) {
      return (
        <ArcusMigrationStatus
          id={currentWithdrawId}
          onClose={() => setIsOpen(false)}
          onMigrateMore={() => setCurrentWithdrawId(undefined)}
        />
      );
    }

    if (!IS_ARCUS_MIGRATION_CONFIGURED || eligibility.isError) {
      return (
        <div tw="flex flex-col gap-1 p-1.25">
          <AlertMessage type={AlertType.Info}>
            {ARCUS_MIGRATION_ERROR_MESSAGES.unavailable}
          </AlertMessage>
        </div>
      );
    }

    if (!arcusAddress) {
      return (
        <div tw="flex flex-col gap-1 p-1.25">
          <AlertMessage type={AlertType.Info}>
            Migrating in one step is available when you connect with your own Ethereum wallet. With
            this sign-in method, withdraw your funds to a wallet you will use on Arcus.
          </AlertMessage>
          {withdrawInstead}
        </div>
      );
    }

    if (eligibility.data == null) {
      return <LoadingSpace id="arcus-migration" tw="min-h-10" />;
    }

    if (!eligibility.data.eligible) {
      return (
        <div tw="flex flex-col gap-1 p-1.25">
          <AlertMessage type={AlertType.Info}>
            {ARCUS_MIGRATION_ERROR_MESSAGES.not_eligible}
          </AlertMessage>
          {withdrawInstead}
        </div>
      );
    }

    return (
      <div tw="h-full w-full p-1.25">
        <ArcusMigrationForm
          arcusAddress={arcusAddress}
          onWithdraw={onWithdraw}
          onWithdrawBroadcastUpdate={onWithdrawBroadcastUpdate}
        />
      </div>
    );
  })();

  return (
    <$Dialog
      isOpen
      withAnimation
      hasHeaderBorder
      setIsOpen={setIsOpen}
      title="Migrate to Arcus"
      placement={isMobile ? DialogPlacement.FullScreen : DialogPlacement.Default}
    >
      {content}
    </$Dialog>
  );
};

const $Dialog = styled(Dialog)`
  --dialog-content-paddingTop: 0;
  --dialog-content-paddingRight: 0;
  --dialog-content-paddingBottom: 0;
  --dialog-content-paddingLeft: 0;
`;
