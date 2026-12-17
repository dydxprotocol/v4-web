import { getAddress, isAddress, zeroAddress } from 'viem';

import {
  ARCUS_CHAIN_ID,
  ARCUS_USDG_ADDRESS,
  FUN_API_URL,
  FUN_ARCUS_PERPS_ACTION,
} from '@/constants/arcusMigration';

import { ArcusMigrationError } from './errors';

/**
 * What Fun's own checkout sends as `clientMetadata` when it asks for a deposit address for a
 * plain token transfer. The field is required; none of it describes this transfer.
 */
const TOKEN_TRANSFER_CLIENT_METADATA = {
  id: '',
  startTimestampMs: 0,
  finalDollarValue: 0,
  latestQuote: null,
  depositAddress: null,
  initSettings: {
    config: { targetAsset: '0x', targetChain: '', targetAssetTicker: '', checkoutItemTitle: '' },
  },
  selectedSourceAssetInfo: { address: '0x', symbol: '', chainId: '', iconSrc: null },
  selectedPaymentMethodInfo: {
    paymentMethod: 'token_transfer',
    title: 'QR Code Transfer',
    description: '',
  },
};

/**
 * Asks Fun for the address to send USDC to so that it ends up as USDG in `arcusAddress`'s Arcus
 * perps account. USDC sent to the address on Arbitrum is converted and deposited by Fun.
 *
 * This is the request Fun's checkout makes for its "transfer crypto" screen, made directly so
 * that the transfer can be sent without the user copying an address.
 *
 * `arcusAddress` is also sent as the Fun user id, which is what the Arcus app uses, so the
 * deposit shows up there among the user's transfers.
 */
export async function requestArcusPerpsDepositAddress({
  apiKey,
  arcusAddress,
}: {
  apiKey: string;
  arcusAddress: string;
}): Promise<string> {
  if (!isAddress(arcusAddress, { strict: false })) {
    throw new ArcusMigrationError('invalid_arcus_address');
  }
  const recipient = getAddress(arcusAddress);

  let response: Response;
  try {
    response = await fetch(`${FUN_API_URL}/eoa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
      body: JSON.stringify({
        toChainId: ARCUS_CHAIN_ID,
        toTokenAddress: ARCUS_USDG_ADDRESS,
        userId: recipient,
        recipientAddr: recipient,
        actionType: FUN_ARCUS_PERPS_ACTION,
        clientMetadata: TOKEN_TRANSFER_CLIENT_METADATA,
      }),
    });
  } catch (error) {
    throw new ArcusMigrationError('deposit_address_failed', `request failed: ${error?.message}`);
  }
  if (!response.ok) {
    throw new ArcusMigrationError('deposit_address_failed', `fun ${response.status}`);
  }

  let body: { depositAddr?: unknown; blocked?: unknown };
  try {
    body = await response.json();
  } catch {
    throw new ArcusMigrationError('deposit_address_failed', 'malformed response');
  }
  if (body.blocked === true) {
    throw new ArcusMigrationError('address_blocked', 'blocked by fun');
  }

  const { depositAddr } = body;
  if (
    typeof depositAddr !== 'string' ||
    !isAddress(depositAddr, { strict: false }) ||
    getAddress(depositAddr) === zeroAddress
  ) {
    // Funds are about to be sent here, so anything but a real address stops the migration
    throw new ArcusMigrationError('deposit_address_failed', 'no deposit address in response');
  }
  return getAddress(depositAddr);
}
