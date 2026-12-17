import { ARCUS_MIGRATION_CONFIG } from '@/constants/arcusMigration';
import { ButtonAction, ButtonType } from '@/constants/buttons';
import { STRING_KEYS } from '@/constants/localization';

import { useAppSelectorWithArgs } from '@/hooks/useParameterizedSelector';
import { useStringGetter } from '@/hooks/useStringGetter';

import { Button } from '@/components/Button';
import { Icon, IconName } from '@/components/Icon';
import { Link } from '@/components/Link';
import { LoadingSpinner } from '@/components/Loading/LoadingSpinner';
import { Output, OutputType } from '@/components/Output';

import { selectWithdraw } from '@/state/transfersSelectors';

import { isTruthy } from '@/lib/isTruthy';
import { truncateAddress } from '@/lib/wallet';

/**
 * Where a transfer to Arcus has got to. It follows the withdrawal out of dYdX, which ends when
 * the USDC reaches the deposit address on Arbitrum. The last leg, the conversion to USDG and the
 * deposit into the Arcus account, happens outside this app and is not tracked here.
 */
export const ArcusMigrationStatus = ({
  id,
  onClose,
  onMigrateMore,
}: {
  id: string;
  onClose: () => void;
  onMigrateMore: () => void;
}) => {
  const stringGetter = useStringGetter();
  const withdraw = useAppSelectorWithArgs(selectWithdraw, id);

  const isSent = withdraw?.status === 'success';
  const hasFailed = withdraw?.status === 'error';
  const { transferAssetRelease } = withdraw ?? {};

  const title = hasFailed
    ? 'The transfer did not complete'
    : isSent
      ? 'Your funds have been sent to Arcus'
      : 'Moving your funds to Arcus';

  const description = hasFailed
    ? transferAssetRelease?.released
      ? stringGetter({
          key: STRING_KEYS.WITHDRAWN_TO_CHAINID,
          params: { CHAIN_ID: transferAssetRelease.chainId },
        })
      : 'The transfer could not be confirmed. Check the transaction below. A transfer that is refunded returns to your dYdX account.'
    : isSent
      ? 'Your USDC has reached the Arcus deposit address. From there it is converted to USDG and added to your perps account, which should take a few minutes.'
      : 'Your USDC is on its way. Expect it to take a few minutes. You can close this window in the meantime.';

  const amount =
    withdraw == null ? (
      <Output tw="inline" value={null} type={OutputType.Fiat} isLoading />
    ) : (
      <Output
        tw="inline"
        value={withdraw.finalAmountUsd ?? withdraw.estimatedAmountUsd}
        type={OutputType.Fiat}
        slotLeft={withdraw.finalAmountUsd ? undefined : '~'}
        slotRight=" USDC"
      />
    );

  const explorerLinks = withdraw?.skipExplorerLink
    ? [
        <Link key={withdraw.txHash} href={withdraw.skipExplorerLink} withIcon isAccent isInline>
          {truncateAddress(withdraw.txHash, '')}
        </Link>,
      ]
    : (withdraw?.transactions ?? [])
        .map((t) =>
          t.explorerLink ? (
            <Link key={t.txHash} href={t.explorerLink} withIcon isAccent isInline>
              {truncateAddress(t.txHash, '')}
            </Link>
          ) : null
        )
        .filter(isTruthy);

  const { appUrl } = ARCUS_MIGRATION_CONFIG;
  const isDone = isSent || hasFailed;

  return (
    <div tw="flex flex-col gap-1 px-2 pb-1.5 pt-2.5">
      <div tw="flex flex-col gap-0.5">
        {hasFailed ? (
          <Icon tw="self-center text-color-error" iconName={IconName.Warning} size="64px" />
        ) : isSent ? (
          <Icon tw="self-center" iconName={IconName.SuccessCircle} size="64px" />
        ) : (
          <LoadingSpinner tw="self-center" id="arcus-migration-status" size="64" strokeWidth="4" />
        )}
        <div tw="flex flex-col items-center gap-0.375 px-3 py-1 text-center">
          <div tw="text-large">{title}</div>
          <div tw="text-color-text-0">{description}</div>
        </div>
      </div>

      <div tw="flex items-center justify-between self-stretch">
        <div tw="text-color-text-0">Sent to Arcus</div>
        {amount}
      </div>
      {withdraw?.arcusMigration && (
        <div tw="flex items-center justify-between self-stretch">
          <div tw="text-color-text-0">Arcus account</div>
          <span title={withdraw.arcusMigration.arcusAddress}>
            {truncateAddress(withdraw.arcusMigration.arcusAddress, '0x')}
          </span>
        </div>
      )}

      {isSent && appUrl && (
        <Button type={ButtonType.Link} href={appUrl} action={ButtonAction.Primary}>
          Open Arcus
        </Button>
      )}
      {isDone && (
        <Button action={ButtonAction.Base} onClick={onMigrateMore}>
          {hasFailed ? 'Try again' : 'Migrate more'}
        </Button>
      )}
      <Button action={isDone ? ButtonAction.Base : ButtonAction.Primary} onClick={onClose}>
        {stringGetter({ key: STRING_KEYS.CLOSE })}
      </Button>

      {explorerLinks.length > 0 && (
        <div tw="row justify-between">
          <span tw="text-color-text-0">
            {stringGetter({ key: STRING_KEYS.VIEW_TRANSACTIONS_SHORT })}
          </span>
          <div tw="row ml-auto gap-0.5 font-small-book">{explorerLinks}</div>
        </div>
      )}
    </div>
  );
};
