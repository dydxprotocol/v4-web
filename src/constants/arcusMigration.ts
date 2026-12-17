import { arbitrum } from 'viem/chains';

import { TokenForTransfer, USDC_ADDRESSES, USDC_DECIMALS } from './tokens';

// An unset variable and one set to nothing are both "not configured"
const readEnv = (value: string | undefined) => {
  const trimmed = value?.trim().replace(/\/+$/, '');
  return trimmed == null || trimmed === '' ? undefined : trimmed;
};

/**
 * Where the Arcus migration talks to. All three come from the build environment, and the
 * migration is offered only when the first two are set.
 */
export const ARCUS_MIGRATION_CONFIG = {
  // The Arcus API host, without a path. For example https://api.arcus.xyz
  apiUrl: readEnv(import.meta.env.VITE_ARCUS_API_URL),
  // A Fun API key that may request deposit addresses from this site's origin
  funApiKey: readEnv(import.meta.env.VITE_FUNKIT_API_KEY),
  // The Arcus web app, linked to once funds are on their way. Optional.
  appUrl: readEnv(import.meta.env.VITE_ARCUS_APP_URL),
};

export const IS_ARCUS_MIGRATION_CONFIGURED =
  ARCUS_MIGRATION_CONFIG.apiUrl != null && ARCUS_MIGRATION_CONFIG.funApiKey != null;

export const FUN_API_URL = 'https://api.fun.xyz/v1';

// Arcus settles on Robinhood Chain, and its collateral is USDG
export const ARCUS_CHAIN_ID = '4663';
export const ARCUS_USDG_ADDRESS = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
// The Fun action that deposits what arrives into the recipient's Arcus perps account
export const FUN_ARCUS_PERPS_ACTION = 'MALLARD_PERPS';

// Funds leave dYdX as USDC and reach Fun's deposit address on Arbitrum
export const ARCUS_MIGRATION_ROUTE_TOKEN: TokenForTransfer = {
  chainId: arbitrum.id.toString(),
  denom: USDC_ADDRESSES[arbitrum.id],
  decimals: USDC_DECIMALS,
};

/**
 * Fun does not process an amount below its minimum: it stays at the deposit address until it is
 * topped up. The minimum for Arbitrum is around $2.50-$3.50 depending on the country, so this
 * leaves room above it for the bridging fee.
 */
export const ARCUS_MIGRATION_MIN_USDC = 5;

/**
 * The most to send in one transfer. The Arbitrum to Robinhood Chain conversion has been refused
 * above roughly $500,000 per fill, so larger balances are moved in several transfers.
 */
export const ARCUS_MIGRATION_MAX_USDC = 450_000;
