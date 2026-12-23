import { toBase64, toBech32, toUtf8 } from '@cosmjs/encoding';
import { isAddress } from 'viem';

import { ArcusMigrationError } from './errors';

const DYDX_BECH32_PREFIX = 'dydx';

/**
 * What the Arcus API accepts to link a dYdX address to an Arcus address
 * (POST /v1/migration/linkDydxAddress).
 */
export type ArcusLinkRequest = {
  dydxAddress: string;
  address: string;
  // Unix seconds
  timestamp: number;
  // base64 of the 33-byte compressed secp256k1 key of dydxAddress
  publicKey: string;
  // base64 of the 64-byte signature, r then s
  signature: string;
  signMode: 'direct';
};

/**
 * The text the dYdX key signs to link its address to `arcusAddress`.
 *
 * The Arcus API rebuilds this from the request and verifies the signature against it, so it has
 * to match byte for byte: five lines joined by a single "\n", no trailing newline, the Arcus
 * address in lowercase hex.
 */
export function buildArcusLinkMessage({
  dydxAddress,
  arcusAddress,
  chainId,
  timestamp,
}: {
  dydxAddress: string;
  arcusAddress: string;
  chainId: string;
  timestamp: number;
}): string {
  return [
    'Arcus migration: link my dYdX account',
    `dYdX address: ${dydxAddress}`,
    `Arcus address: ${arcusAddress.toLowerCase()}`,
    `Chain ID: ${chainId}`,
    `Timestamp: ${timestamp}`,
  ].join('\n');
}

/**
 * Signs the link of `dydxAddress` to `arcusAddress` with the dYdX account's private key.
 *
 * Refuses to sign when `privateKey` is not the key of `dydxAddress`: the API would reject the
 * link anyway, and a signature naming an address should only ever come from that address's key.
 */
export async function signArcusLink({
  privateKey,
  dydxAddress,
  arcusAddress,
  chainId,
  timestamp,
}: {
  privateKey: Uint8Array;
  dydxAddress: string;
  arcusAddress: string;
  chainId: string;
  timestamp: number;
}): Promise<ArcusLinkRequest> {
  if (!isAddress(arcusAddress, { strict: false })) {
    throw new ArcusMigrationError('invalid_arcus_address');
  }
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new ArcusMigrationError('link_failed', 'invalid timestamp');
  }

  const { Secp256k1, ripemd160, sha256 } = await import('@cosmjs/crypto');

  const { pubkey } = await Secp256k1.makeKeypair(privateKey);
  const publicKey = Secp256k1.compressPubkey(pubkey);
  if (toBech32(DYDX_BECH32_PREFIX, ripemd160(sha256(publicKey))) !== dydxAddress) {
    throw new ArcusMigrationError('missing_key');
  }

  const message = buildArcusLinkMessage({ dydxAddress, arcusAddress, chainId, timestamp });
  const signature = await Secp256k1.createSignature(sha256(toUtf8(message)), privateKey);

  return {
    dydxAddress,
    address: arcusAddress.toLowerCase(),
    timestamp,
    publicKey: toBase64(publicKey),
    // toFixedLength is r, s and a recovery byte. The API takes r and s only.
    signature: toBase64(signature.toFixedLength().slice(0, 64)),
    signMode: 'direct',
  };
}
