/* eslint-disable react/no-unstable-nested-components */
import React from 'react';

import { DialogTypes } from '@/constants/dialogs';
import { isMainnet } from '@/constants/networks';

import { CriteriaDialog } from '@/views/Affiliates/CriteriaDialog';
import { AcknowledgeTermsDialog } from '@/views/dialogs/AcknowledgeTermsDialog';
import { AdjustIsolatedMarginDialog } from '@/views/dialogs/AdjustIsolatedMarginDialog';
import { ArcusMigrationDialog } from '@/views/dialogs/ArcusMigrationDialog/ArcusMigrationDialog';
import { CancelAllOrdersConfirmationDialog } from '@/views/dialogs/CancelAllOrdersConfirmationDialog';
import { CancelOrphanedTriggerOrdersDialog } from '@/views/dialogs/CancelOrphanedTriggerOrdersDialog';
import { CancelPendingOrdersDialog } from '@/views/dialogs/CancelPendingOrdersDialog';
import { CheckEmailDialog } from '@/views/dialogs/CheckEmailDialog';
import { CloseAllPositionsConfirmationDialog } from '@/views/dialogs/CloseAllPositionsConfirmationDialog';
import { ClosePositionDialog } from '@/views/dialogs/ClosePositionDialog';
import { CoinbaseDepositDialog } from '@/views/dialogs/CoinbaseDepositDialog';
import { ComplianceConfigDialog } from '@/views/dialogs/ComplianceConfigDialog';
import { ConfirmPendingDepositDialog } from '@/views/dialogs/ConfirmPendingDepositDialog';
import { FillDetailsDialog } from '@/views/dialogs/DetailsDialog/FillDetailsDialog';
import { OrderDetailsDialog } from '@/views/dialogs/DetailsDialog/OrderDetailsDialog';
import { DisconnectDialog } from '@/views/dialogs/DisconnectDialog';
import { DisplaySettingsDialog } from '@/views/dialogs/DisplaySettingsDialog';
import { EmailSignInStatusDialog } from '@/views/dialogs/EmailSignInStatusDialog';
import { ExchangeOfflineDialog } from '@/views/dialogs/ExchangeOfflineDialog';
import { ExternalLinkDialog } from '@/views/dialogs/ExternalLinkDialog';
import { ExternalNavKeplrDialog } from '@/views/dialogs/ExternalNavKeplrDialog';
import { ExternalNavStrideDialog } from '@/views/dialogs/ExternalNavStrideDialog';
import { GlobalCommandDialog } from '@/views/dialogs/GlobalCommandDialog';
import { HelpDialog } from '@/views/dialogs/HelpDialog';
import { ManageAccountDialog } from '@/views/dialogs/ManageAccountDialog/ManageAccountDialog';
import { MnemonicExportDialog } from '@/views/dialogs/MnemonicExportDialog';
import { MobileDownloadDialog } from '@/views/dialogs/MobileDownloadDialog';
import { OnboardingDialog } from '@/views/dialogs/OnboardingDialog';
import { PredictionMarketIntroDialog } from '@/views/dialogs/PredictionMarketIntroDialog';
import { PreferencesDialog } from '@/views/dialogs/PreferencesDialog';
import { RateLimitDialog } from '@/views/dialogs/RateLimitDialog';
import { ReclaimChildSubaccountFundsDialog } from '@/views/dialogs/ReclaimChildSubaccountFundsDialog';
import { ReferralDialog } from '@/views/dialogs/ReferralDialog';
import { RestrictedGeoDialog } from '@/views/dialogs/RestrictedGeoDialog';
import { RestrictedWalletDialog } from '@/views/dialogs/RestrictedWalletDialog';
import { SetMarketLeverageDialog } from '@/views/dialogs/SetMarketLeverageDialog';
import { SetupPasskeyDialog } from '@/views/dialogs/SetupPasskeyDialog';
import { ShareAffiliateDialog } from '@/views/dialogs/ShareAffiliateDialog';
import { SharePNLAnalyticsDialog } from '@/views/dialogs/SharePNLAnalyticsDialog';
import { SimpleUiTradeDialog } from '@/views/dialogs/SimpleUiTradeDialog/SimpleUiTradeDialog';
import { StakeDialog } from '@/views/dialogs/StakeDialog';
import { StakingRewardDialog } from '@/views/dialogs/StakingRewardDialog';
import { TestnetFaucetDialog } from '@/views/dialogs/TestnetFaucetDialog';
import { TradeDialog } from '@/views/dialogs/TradeDialog';
import { TradingKeysDialog } from '@/views/dialogs/TradingKeysDialog';
import { TransferDialog } from '@/views/dialogs/TransferDialog';
import { DepositAddressDialog } from '@/views/dialogs/TransferDialogs/DepositAddressDialog';
import { DepositDialog2 } from '@/views/dialogs/TransferDialogs/DepositDialog2/DepositDialog2';
import { InjectiveDepositDialog } from '@/views/dialogs/TransferDialogs/InjectiveDepositDialog';
import { TransferStatusDialog } from '@/views/dialogs/TransferDialogs/TransferStatusDialog';
import { WithdrawDialog2 } from '@/views/dialogs/TransferDialogs/WithdrawDialog2/WithdrawDialog2';
import { TriggersDialog } from '@/views/dialogs/TriggersDialog';
import { UnstakeDialog } from '@/views/dialogs/UnstakeDialog';
import { VaultDepositWithdrawDialog } from '@/views/dialogs/VaultDepositWithdrawDialog';
import { WithdrawFromSubaccountDialog } from '@/views/dialogs/WithdrawFromSubaccountDialog';
import { WithdrawalGateDialog } from '@/views/dialogs/WithdrawalGateDialog';

import { useAppDispatch, useAppSelector } from '@/state/appTypes';
import { closeDialog, openDialog } from '@/state/dialogs';
import { getActiveDialog } from '@/state/dialogsSelectors';
import { selectIsTurnkeyConnected } from '@/state/walletSelectors';

export const DialogManager = React.memo(() => {
  const dispatch = useAppDispatch();
  const activeDialog = useAppSelector(getActiveDialog);
  const isTurnkey = useAppSelector(selectIsTurnkeyConnected);

  if (!activeDialog) return null;

  const modalProps = {
    setIsOpen: (isOpen: boolean) => {
      dispatch(isOpen ? openDialog(activeDialog) : closeDialog());
    },
  };

  return DialogTypes.match(activeDialog, {
    AcknowledgeTerms: (args) => <AcknowledgeTermsDialog {...args} {...modalProps} />,
    AdjustIsolatedMargin: (args) => <AdjustIsolatedMarginDialog {...args} {...modalProps} />,
    ArcusMigration: (args) => <ArcusMigrationDialog {...args} {...modalProps} />,
    CheckEmail: (args) => <CheckEmailDialog {...args} {...modalProps} />,
    ClosePosition: (args) => <ClosePositionDialog {...args} {...modalProps} />,
    CloseAllPositionsConfirmation: (args) => (
      <CloseAllPositionsConfirmationDialog {...args} {...modalProps} />
    ),
    CancelAllOrdersConfirmation: (args) => (
      <CancelAllOrdersConfirmationDialog {...args} {...modalProps} />
    ),
    CancelOrphanedTriggers: (args) => (
      <CancelOrphanedTriggerOrdersDialog {...args} {...modalProps} />
    ),
    CancelPendingOrders: (args) => <CancelPendingOrdersDialog {...args} {...modalProps} />,
    CoinbaseDepositDialog: (args) => <CoinbaseDepositDialog {...args} {...modalProps} />,
    ComplianceConfig: (args) => <ComplianceConfigDialog {...args} {...modalProps} />,
    ConfirmPendingDeposit: (args) => <ConfirmPendingDepositDialog {...args} {...modalProps} />,
    DepositAddresses: (args) => <DepositAddressDialog {...args} {...modalProps} />,
    Deposit2: (args) =>
      isMainnet ? (
        isTurnkey ? (
          <DepositAddressDialog {...args} {...modalProps} />
        ) : (
          <DepositDialog2 {...args} {...modalProps} />
        )
      ) : (
        <TestnetFaucetDialog {...modalProps} />
      ),
    DisconnectWallet: (args) => <DisconnectDialog {...args} {...modalProps} />,
    DisplaySettings: (args) => <DisplaySettingsDialog {...args} {...modalProps} />,
    EmailSignInStatus: (args) => <EmailSignInStatusDialog {...args} {...modalProps} />,
    ExchangeOffline: (args) => <ExchangeOfflineDialog {...args} {...modalProps} />,
    ExternalLink: (args) => <ExternalLinkDialog {...args} {...modalProps} />,
    ExternalNavStride: (args) => <ExternalNavStrideDialog {...args} {...modalProps} />,
    FillDetails: (args) => <FillDetailsDialog {...args} {...modalProps} />,
    GlobalCommand: (args) => <GlobalCommandDialog {...args} {...modalProps} />,
    Help: (args) => <HelpDialog {...args} {...modalProps} />,
    InjectiveDeposit: (args) => <InjectiveDepositDialog {...args} {...modalProps} />,
    ExternalNavKeplr: (args) => <ExternalNavKeplrDialog {...args} {...modalProps} />,
    ManageAccount: (args) => <ManageAccountDialog {...args} {...modalProps} />,
    MnemonicExport: (args) => <MnemonicExportDialog {...args} {...modalProps} />,
    MobileDownload: (args) => <MobileDownloadDialog {...args} {...modalProps} />,
    Onboarding: (args) => <OnboardingDialog {...args} {...modalProps} />,
    OrderDetails: (args) => <OrderDetailsDialog {...args} {...modalProps} />,
    PredictionMarketIntro: (args) => <PredictionMarketIntroDialog {...args} {...modalProps} />,
    Preferences: (args) => <PreferencesDialog {...args} {...modalProps} />,
    RateLimit: (args) => <RateLimitDialog {...args} {...modalProps} />,
    ReclaimChildSubaccountFunds: (args) => (
      <ReclaimChildSubaccountFundsDialog {...args} {...modalProps} />
    ),
    Referral: (args) => <ReferralDialog {...args} {...modalProps} />,
    RestrictedGeo: (args) => <RestrictedGeoDialog {...args} {...modalProps} />,
    RestrictedWallet: (args) => <RestrictedWalletDialog {...args} {...modalProps} />,
    SetMarketLeverage: (args) => <SetMarketLeverageDialog {...args} {...modalProps} />,
    SetupPasskey: (args) => <SetupPasskeyDialog {...args} {...modalProps} />,
    ShareAffiliate: (args) => <ShareAffiliateDialog {...args} {...modalProps} />,
    SharePNLAnalytics: (args) => <SharePNLAnalyticsDialog {...args} {...modalProps} />,
    SimpleUiTrade: (args) => <SimpleUiTradeDialog {...args} {...modalProps} />,
    Stake: (args) => <StakeDialog {...args} {...modalProps} />,
    StakingReward: (args) => <StakingRewardDialog {...args} {...modalProps} />,
    Trade: (args) => <TradeDialog {...args} {...modalProps} />,
    Triggers: (args) => <TriggersDialog {...args} {...modalProps} />,
    Transfer: (args) => <TransferDialog {...args} {...modalProps} />,
    TradingKeys: (args) => <TradingKeysDialog {...args} {...modalProps} />,
    TransferStatus: (args) => <TransferStatusDialog {...args} {...modalProps} />,
    Unstake: (args) => <UnstakeDialog {...args} {...modalProps} />,
    VaultDepositWithdraw: (args) => <VaultDepositWithdrawDialog {...args} {...modalProps} />,
    Withdraw2: (args) => <WithdrawDialog2 {...args} {...modalProps} />,
    WithdrawalGated: (args) => <WithdrawalGateDialog {...args} {...modalProps} />,
    WithdrawFromSubaccount: (args) => <WithdrawFromSubaccountDialog {...args} {...modalProps} />,
    Criteria: (args) => <CriteriaDialog {...args} {...modalProps} />,
  });
});
