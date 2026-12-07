import { useEffect, useLayoutEffect, useMemo, useState } from 'react';

import styled from 'styled-components';
import { avalanche, polygon } from 'viem/chains';

import { AlertType } from '@/constants/alerts';
import { AnalyticsEvents } from '@/constants/analytics';
import { ASSET_ICON_MAP } from '@/constants/assets';
import { CHAIN_INFO, EVM_DEPOSIT_CHAINS } from '@/constants/chains';
import { ComplianceStates } from '@/constants/compliance';
import { DepositDialog2Props, DialogProps } from '@/constants/dialogs';
import { STRING_KEYS } from '@/constants/localization';
import { SOLANA_MAINNET_ID } from '@/constants/solana';

import { useAccounts } from '@/hooks/useAccounts';
import { useBreakpoints } from '@/hooks/useBreakpoints';
import { useComplianceState } from '@/hooks/useComplianceState';
import { useDepositAddress } from '@/hooks/useDepositAddress';
import { useLocaleSeparators } from '@/hooks/useLocaleSeparators';
import { useStringGetter } from '@/hooks/useStringGetter';
import { useTurnkeyAuth } from '@/providers/TurnkeyAuthProvider';

import breakpoints from '@/styles/breakpoints';

import { AlertMessage } from '@/components/AlertMessage';
import { Dialog, DialogPlacement } from '@/components/Dialog';
import { formatNumberOutput, OutputType } from '@/components/Output';

import { useAppSelector } from '@/state/appTypes';
import { getSelectedLocale } from '@/state/localizationSelectors';

import { track } from '@/lib/analytics/analytics';
import { calc } from '@/lib/do';

import { DepositAddressCard } from './DepositAddressCard';
import { DepositNetworkSelect } from './DepositNetworkSelect';

const MIN_DEPOSIT = 20;
const MAX_DEPOSIT = 100_000;

export const DepositAddressDialog = ({ setIsOpen }: DialogProps<DepositDialog2Props>) => {
  const [selectedChain, setSelectedChain] = useState('1');
  const { isMobile } = useBreakpoints();
  const stringGetter = useStringGetter();
  const { complianceState } = useComplianceState();

  const { dydxAddress } = useAccounts();
  const { isUploadingAddress } = useTurnkeyAuth();
  const {
    depositAddresses,
    isLoadingDepositAddresses,
    failedToFetchDepositAddresses,
    fetchDepositAddressesError,
  } = useDepositAddress();

  useEffect(() => {
    // Optimistic Deposit Initiated for tracking purposes
    track(AnalyticsEvents.TurnkeyDepositInitiated({}));
  }, []);

  useEffect(() => {
    if (failedToFetchDepositAddresses && dydxAddress) {
      track(
        AnalyticsEvents.TurnkeyFetchDepositAddressError({
          dydxAddress,
          error: fetchDepositAddressesError?.message ?? 'Unknown error',
        })
      );
    }
  }, [failedToFetchDepositAddresses, fetchDepositAddressesError?.message, dydxAddress]);

  const chains = useMemo(() => {
    const evmChains = EVM_DEPOSIT_CHAINS.map((chain) => {
      return chain.id;
    }).filter((chainId) => chainId !== polygon.id); // Polygon unsupported for now

    return [...evmChains, SOLANA_MAINNET_ID];
  }, []);

  const perpsDepositAddress: string | undefined = useMemo(() => {
    if (depositAddresses == null) {
      return undefined;
    }

    if (selectedChain === avalanche.id.toString()) {
      return depositAddresses.avalancheAddress;
    }

    if (selectedChain === SOLANA_MAINNET_ID) {
      return depositAddresses.svmAddress;
    }

    return depositAddresses.evmAddress;
  }, [depositAddresses, selectedChain]);

  useEffect(() => {
    if (chains[0] == null) {
      return;
    }

    setSelectedChain(chains[0].toString());
  }, [chains]);

  const { decimal: decimalSeparator, group: groupSeparator } = useLocaleSeparators();
  const selectedLocale = useAppSelector(getSelectedLocale);

  const supportedAssets = useMemo(() => {
    return [{ icon: ASSET_ICON_MAP.USDC, name: 'USDC' }];
  }, []);

  const warningMessage = useMemo(() => {
    const chainName = CHAIN_INFO[selectedChain]?.name;

    const assets = 'USDC';

    const warningMessageParams = calc(() => {
      const maxDeposit = formatNumberOutput(MAX_DEPOSIT, OutputType.CompactNumber, {
        decimalSeparator,
        groupSeparator,
        selectedLocale,
      });

      return {
        MIN_INSTANT_DEPOSIT: MIN_DEPOSIT,
        MAX_DEPOSIT: maxDeposit,
      };
    });

    return (
      <AlertMessage withAccentText type={AlertType.Warning} tw="font-small-medium">
        <div tw="row">
          <span>
            {stringGetter({
              key: STRING_KEYS.DEPOSIT_LOSS_OF_FUNDS_WARNING,
              params: {
                ASSETS: <strong>{assets}</strong>,
                NETWORK: <strong>{chainName}</strong>,
                MIN_AMOUNT_TO_DEPOSIT: 20,
                MIN_INSTANT_DEPOSIT: warningMessageParams.MIN_INSTANT_DEPOSIT,
                MAX_DEPOSIT: warningMessageParams.MAX_DEPOSIT,
                LOSS_OF_FUNDS: (
                  <strong>
                    {stringGetter({
                      key: STRING_KEYS.LOSS_OF_FUNDS,
                    })}
                  </strong>
                ),
              },
            })}
          </span>
        </div>
      </AlertMessage>
    );
  }, [selectedChain, stringGetter, decimalSeparator, groupSeparator, selectedLocale]);

  const getAcceptedAssets = (_id: string | number) => {
    return stringGetter({ key: STRING_KEYS.ACCEPTS_ONLY_USDC });
  };

  useLayoutEffect(() => {
    if (complianceState !== ComplianceStates.FULL_ACCESS) {
      setIsOpen(false);
    }
  }, [complianceState, setIsOpen]);

  const perpetualsContent = (
    <div tw="flexColumn gap-1">
      <DepositNetworkSelect
        chains={chains}
        selectedChain={selectedChain}
        onSelectChain={setSelectedChain}
        getAcceptedAssets={getAcceptedAssets}
      />

      <DepositAddressCard
        address={perpsDepositAddress}
        supportedAssets={supportedAssets}
        isLoading={isUploadingAddress || isLoadingDepositAddresses}
        error={failedToFetchDepositAddresses}
        errorMessage={stringGetter({ key: STRING_KEYS.SOMETHING_WENT_WRONG })}
      />

      {warningMessage}
    </div>
  );

  return (
    <$Dialog
      isOpen
      withAnimation
      setIsOpen={setIsOpen}
      title={
        <div
          tw="w-full text-center"
          css={{
            marginLeft: 'var(--closeIcon-size)', // Keeps title centered despite close icon
          }}
        >
          {stringGetter({ key: STRING_KEYS.DEPOSIT })}
        </div>
      }
      placement={isMobile ? DialogPlacement.FullScreen : DialogPlacement.Default}
      hasHeaderBorder
    >
      <div tw="h-full w-full overflow-hidden p-1.25">{perpetualsContent}</div>
    </$Dialog>
  );
};

const $Dialog = styled(Dialog)`
  --dialog-content-paddingTop: 0;
  --dialog-content-paddingRight: 0;
  --dialog-content-paddingBottom: 0;
  --dialog-content-paddingLeft: 0;

  @media ${breakpoints.notMobile} {
    max-width: 26.25rem;
  }
`;
