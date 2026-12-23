import { useQuery } from '@tanstack/react-query';
import { getAddress, isAddress } from 'viem';

import { ARCUS_MIGRATION_CONFIG, IS_ARCUS_MIGRATION_CONFIGURED } from '@/constants/arcusMigration';
import { timeUnits } from '@/constants/time';
import { ConnectorType, WalletNetworkType } from '@/constants/wallets';

import { useAccounts } from '@/hooks/useAccounts';

import { getDydxEligibility } from '@/lib/arcusMigration/arcusApi';

// Wallets whose EVM address is the user's own key, and so is the same account on Arcus. An
// embedded wallet (Privy, Turnkey) has an address that only exists inside this app.
const SELF_CUSTODIED_EVM_CONNECTORS: ConnectorType[] = [
  ConnectorType.Injected,
  ConnectorType.Coinbase,
  ConnectorType.WalletConnect,
];

/**
 * Who would be migrating, and where to. `arcusAddress` is set only when the connected wallet is
 * one the user can also connect to Arcus with, in which case its address is their Arcus account.
 */
export function useArcusMigrationAccount() {
  const { dydxAddress, sourceAccount } = useAccounts();

  const connectorType = sourceAccount.walletInfo?.connectorType;
  const arcusAddress =
    sourceAccount.chain === WalletNetworkType.Evm &&
    connectorType != null &&
    SELF_CUSTODIED_EVM_CONNECTORS.includes(connectorType) &&
    sourceAccount.address != null &&
    isAddress(sourceAccount.address, { strict: false })
      ? getAddress(sourceAccount.address)
      : undefined;

  return { dydxAddress, arcusAddress };
}

/**
 * Whether the connected dYdX account may be linked to an Arcus address. Not asked at all unless
 * the migration is configured and the connected wallet can be used on Arcus.
 *
 * A failed request leaves `data` undefined, which callers read as "do not offer the migration":
 * it is how the migration is switched off from the Arcus side.
 */
export function useArcusMigrationEligibility() {
  const { dydxAddress, arcusAddress } = useArcusMigrationAccount();
  const { apiUrl } = ARCUS_MIGRATION_CONFIG;

  return useQuery({
    queryKey: ['arcusMigration', 'eligibility', apiUrl, dydxAddress],
    queryFn: () => getDydxEligibility(apiUrl!, dydxAddress!),
    enabled: IS_ARCUS_MIGRATION_CONFIGURED && dydxAddress != null && arcusAddress != null,
    staleTime: 5 * timeUnits.minute,
    retry: false,
  });
}
