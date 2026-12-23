import { fromHex } from '@cosmjs/encoding';
import { describe, expect, it } from 'vitest';

import { ArcusMigrationError } from '../errors';
import { buildArcusLinkMessage, signArcusLink } from '../link';

/**
 * The same values are pinned in the Arcus API's tests (v5-monorepo:
 * api-handlers/handler/dydx_migration_handler_test.go and
 * signature-verification/cosmossign/cosmossign_test.go), which verify this exact signature over
 * this exact message. If either side changes the message format, one of the two suites fails.
 *
 * The private key is sha256("arcus-dydx-migration-test-key-1") and has never held funds.
 */
const PRIVATE_KEY = fromHex('9c3254e636fd902118f1edfd532bf424f54f6e7bcc4b61f50deb3e27c20ef6c1');
const PUBLIC_KEY = 'AybFwtGV/5GxShjbUaWHO8e8n1u9oWHssmbffdwzlCMT';
const DYDX_ADDRESS = 'dydx14mn06vs3fv7j5gpd4q0gtmlc38k325wfktvg4f';
const ARCUS_ADDRESS = '0x52908400098527886e0f7030069857d2e4169ee7';
const TIMESTAMP = 1797530000;
const MESSAGE =
  'Arcus migration: link my dYdX account\n' +
  'dYdX address: dydx14mn06vs3fv7j5gpd4q0gtmlc38k325wfktvg4f\n' +
  'Arcus address: 0x52908400098527886e0f7030069857d2e4169ee7\n' +
  'Chain ID: dydx-mainnet-1\n' +
  'Timestamp: 1797530000';
const SIGNATURE =
  'A0wsjH9JsKiSgkzCP7vpFfQcwQ0Tip2A/DXrhmq4GxJfd8EQjRTLTKN15qJdAk4Qhs5VbEQdU6dkjaaBHUWK2w==';

const linkParams = {
  privateKey: PRIVATE_KEY,
  dydxAddress: DYDX_ADDRESS,
  arcusAddress: ARCUS_ADDRESS,
  chainId: 'dydx-mainnet-1',
  timestamp: TIMESTAMP,
};

describe('buildArcusLinkMessage', () => {
  it('builds the text the Arcus API verifies against', () => {
    expect(buildArcusLinkMessage(linkParams)).toEqual(MESSAGE);
  });

  it('puts the Arcus address in lowercase whatever case it is given in', () => {
    expect(
      buildArcusLinkMessage({
        ...linkParams,
        arcusAddress: '0x52908400098527886E0F7030069857D2E4169EE7',
      })
    ).toEqual(MESSAGE);
  });
});

describe('signArcusLink', () => {
  it('produces the request the Arcus API accepts', async () => {
    expect(await signArcusLink(linkParams)).toEqual({
      dydxAddress: DYDX_ADDRESS,
      address: ARCUS_ADDRESS,
      timestamp: TIMESTAMP,
      publicKey: PUBLIC_KEY,
      signature: SIGNATURE,
      signMode: 'direct',
    });
  });

  it('signs the lowercase address for a checksummed one', async () => {
    const request = await signArcusLink({
      ...linkParams,
      arcusAddress: '0x52908400098527886E0F7030069857D2E4169EE7',
    });
    expect(request.address).toEqual(ARCUS_ADDRESS);
    expect(request.signature).toEqual(SIGNATURE);
  });

  it('signs a different link for a different Arcus address, chain or time', async () => {
    const other = await signArcusLink({
      ...linkParams,
      arcusAddress: '0xde709f2102306220921060314715629080e2fb77',
    });
    const testnet = await signArcusLink({ ...linkParams, chainId: 'dydx-testnet-4' });
    const later = await signArcusLink({ ...linkParams, timestamp: TIMESTAMP + 1 });
    expect(new Set([SIGNATURE, other.signature, testnet.signature, later.signature]).size).toBe(4);
  });

  it('refuses to sign with a key that is not the key of the dYdX address', async () => {
    await expect(
      signArcusLink({
        ...linkParams,
        dydxAddress: 'dydx1zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3gyexjc',
      })
    ).rejects.toMatchObject({ code: 'missing_key' });
  });

  it.each([[''], ['0x1234'], [DYDX_ADDRESS], [`${ARCUS_ADDRESS}00`]])(
    'refuses %j as an Arcus address',
    async (arcusAddress) => {
      await expect(signArcusLink({ ...linkParams, arcusAddress })).rejects.toBeInstanceOf(
        ArcusMigrationError
      );
    }
  );

  it.each([[0], [-1], [1.5], [Number.NaN]])(
    'refuses %s as a timestamp in seconds',
    async (timestamp) => {
      await expect(signArcusLink({ ...linkParams, timestamp })).rejects.toBeInstanceOf(
        ArcusMigrationError
      );
    }
  );
});
