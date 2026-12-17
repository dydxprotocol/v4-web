import { describe, expect, it, vi } from 'vitest';

import type { ArcusLinkResponse } from '../arcusApi';
import { ArcusMigrationError } from '../errors';
import type { ArcusLinkRequest } from '../link';
import { ArcusMigrationDeps, ArcusMigrationStep, runArcusMigration } from '../migrate';

const API_URL = 'https://api.arcus.test';
const DYDX_ADDRESS = 'dydx14mn06vs3fv7j5gpd4q0gtmlc38k325wfktvg4f';
const ARCUS_ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const DEPOSIT_ADDRESS = '0xDE709F2102306220921060314715629080e2fB77';
const PRIVATE_KEY = new Uint8Array(32).fill(7);

const LINK_REQUEST: ArcusLinkRequest = {
  dydxAddress: DYDX_ADDRESS,
  address: ARCUS_ADDRESS.toLowerCase(),
  timestamp: 1797530000,
  publicKey: 'pub',
  signature: 'sig',
  signMode: 'direct',
};
const LINK_RESPONSE: ArcusLinkResponse = {
  dydxAddress: DYDX_ADDRESS,
  address: ARCUS_ADDRESS.toLowerCase(),
  linkedAt: 1797530010000,
  accessGranted: true,
  alreadyHadAccess: false,
};

/**
 * A migration where every step succeeds, recording the order things happen in. Tests override
 * the one piece they are about.
 */
function setup(overrides: Partial<ArcusMigrationDeps> = {}) {
  const calls: string[] = [];
  const steps: ArcusMigrationStep[] = [];

  const deps: ArcusMigrationDeps = {
    getArcusServerTimeSeconds: vi.fn(async () => {
      calls.push('time');
      return 1797530000;
    }),
    signArcusLink: vi.fn(async () => {
      calls.push('sign');
      return LINK_REQUEST;
    }),
    linkDydxAddress: vi.fn(async () => {
      calls.push('link');
      return LINK_RESPONSE;
    }),
    requestArcusPerpsDepositAddress: vi.fn(async () => {
      calls.push('depositAddress');
      return DEPOSIT_ADDRESS;
    }),
    nowSeconds: () => 1700000000,
    ...overrides,
  };
  const executeWithdraw = vi.fn(async (_options: unknown) => {
    calls.push('withdraw');
    return { success: true } as { success: boolean; errorMessage?: string };
  });
  const onLinked = vi.fn();

  const params = {
    apiUrl: API_URL as string | undefined,
    funApiKey: 'fun-key' as string | undefined,
    dydxAddress: DYDX_ADDRESS as string | undefined,
    arcusAddress: ARCUS_ADDRESS as string | undefined,
    chainId: 'dydx-mainnet-1',
    privateKey: PRIVATE_KEY as Uint8Array | null | undefined,
    isEligible: true as boolean | undefined,
    executeWithdraw,
    onStep: (step: ArcusMigrationStep) => steps.push(step),
    onLinked,
  };
  return { deps, params, calls, steps, executeWithdraw, onLinked };
}

describe('runArcusMigration', () => {
  it('links, then gets the deposit address, then withdraws to exactly that address', async () => {
    const { deps, params, calls, steps, executeWithdraw, onLinked } = setup();

    const outcome = await runArcusMigration(params, deps);

    expect(outcome).toEqual({ success: true, depositAddress: DEPOSIT_ADDRESS });
    expect(calls).toEqual(['time', 'sign', 'link', 'depositAddress', 'withdraw']);
    expect(steps).toEqual(['linking', 'preparing', 'transferring']);

    expect(deps.signArcusLink).toHaveBeenCalledWith({
      privateKey: PRIVATE_KEY,
      dydxAddress: DYDX_ADDRESS,
      arcusAddress: ARCUS_ADDRESS,
      chainId: 'dydx-mainnet-1',
      timestamp: 1797530000,
    });
    expect(deps.linkDydxAddress).toHaveBeenCalledWith(API_URL, LINK_REQUEST);
    expect(deps.requestArcusPerpsDepositAddress).toHaveBeenCalledWith({
      apiKey: 'fun-key',
      arcusAddress: ARCUS_ADDRESS,
    });
    expect(executeWithdraw).toHaveBeenCalledTimes(1);
    expect(executeWithdraw).toHaveBeenCalledWith({
      destinationAddress: DEPOSIT_ADDRESS,
      arcusMigration: { arcusAddress: ARCUS_ADDRESS, depositAddress: DEPOSIT_ADDRESS },
    });
    expect(onLinked).toHaveBeenCalledWith(LINK_RESPONSE);
  });

  it('signs with this device’s clock when the Arcus clock cannot be read', async () => {
    const { deps, params, calls } = setup({
      getArcusServerTimeSeconds: vi.fn(async () => {
        throw new Error('offline');
      }),
    });

    const outcome = await runArcusMigration(params, deps);

    expect(outcome.success).toBe(true);
    expect(deps.signArcusLink).toHaveBeenCalledWith(
      expect.objectContaining({ timestamp: 1700000000 })
    );
    expect(calls).toEqual(['sign', 'link', 'depositAddress', 'withdraw']);
  });

  // Each of these is a reason not to start. Nothing may be signed, sent or requested.
  it.each([
    ['the Arcus API is not configured', { apiUrl: undefined }, 'unavailable'],
    ['the Fun key is not configured', { funApiKey: undefined }, 'unavailable'],
    ['there is no Arcus address', { arcusAddress: undefined }, 'invalid_arcus_address'],
    ['the account is not eligible', { isEligible: false }, 'not_eligible'],
    ['eligibility is not known', { isEligible: undefined }, 'not_eligible'],
    ['the dYdX key is not available', { privateKey: undefined }, 'missing_key'],
    ['the dYdX key is locked', { privateKey: null }, 'missing_key'],
    ['there is no dYdX address', { dydxAddress: undefined }, 'missing_key'],
  ])('does nothing when %s', async (_name, override, code) => {
    const { deps, params, calls, executeWithdraw } = setup();

    const outcome = await runArcusMigration({ ...params, ...override }, deps);

    expect(outcome).toMatchObject({ success: false, step: 'linking', code });
    expect(calls).toEqual([]);
    expect(executeWithdraw).not.toHaveBeenCalled();
  });

  it.each([
    ['linked_elsewhere' as const],
    ['address_blocked' as const],
    ['unavailable' as const],
    ['link_incomplete' as const],
    ['link_failed' as const],
  ])('never withdraws when the link is refused (%s)', async (code) => {
    const { deps, params, calls, executeWithdraw, onLinked } = setup({
      linkDydxAddress: vi.fn(async () => {
        throw new ArcusMigrationError(code);
      }),
    });

    const outcome = await runArcusMigration(params, deps);

    expect(outcome).toMatchObject({ success: false, step: 'linking', code });
    expect(calls).toEqual(['time', 'sign']);
    expect(deps.requestArcusPerpsDepositAddress).not.toHaveBeenCalled();
    expect(executeWithdraw).not.toHaveBeenCalled();
    expect(onLinked).not.toHaveBeenCalled();
  });

  it('reports an unexpected failure while linking as a link failure', async () => {
    const { deps, params, executeWithdraw } = setup({
      signArcusLink: vi.fn(async () => {
        throw new TypeError('crypto unavailable');
      }),
    });

    const outcome = await runArcusMigration(params, deps);

    expect(outcome).toMatchObject({ success: false, step: 'linking', code: 'link_failed' });
    expect(executeWithdraw).not.toHaveBeenCalled();
  });

  it.each([
    ['Fun flags the account', new ArcusMigrationError('address_blocked'), 'address_blocked'],
    [
      'Fun returns no address',
      new ArcusMigrationError('deposit_address_failed'),
      'deposit_address_failed',
    ],
    ['the request throws something else', new TypeError('boom'), 'deposit_address_failed'],
  ])('never withdraws when there is no deposit address: %s', async (_name, error, code) => {
    const { deps, params, calls, steps, executeWithdraw } = setup({
      requestArcusPerpsDepositAddress: vi.fn(async () => {
        throw error;
      }),
    });

    const outcome = await runArcusMigration(params, deps);

    expect(outcome).toMatchObject({ success: false, step: 'preparing', code });
    expect(calls).toEqual(['time', 'sign', 'link']);
    expect(steps).toEqual(['linking', 'preparing']);
    expect(executeWithdraw).not.toHaveBeenCalled();
  });

  it('reports why the withdrawal failed when it says', async () => {
    const { deps, params, executeWithdraw } = setup();
    executeWithdraw.mockResolvedValueOnce({
      success: false,
      errorMessage: 'Withdrawal would undercollateralize your account',
    });

    const outcome = await runArcusMigration(params, deps);

    expect(outcome).toMatchObject({
      success: false,
      step: 'transferring',
      code: 'transfer_failed',
      transferErrorMessage: 'Withdrawal would undercollateralize your account',
    });
    expect(executeWithdraw).toHaveBeenCalledTimes(1);
  });

  it('reports a withdrawal that throws as a transfer failure', async () => {
    const { deps, params, executeWithdraw } = setup();
    executeWithdraw.mockRejectedValueOnce(new Error('signer unavailable'));

    const outcome = await runArcusMigration(params, deps);

    expect(outcome).toMatchObject({
      success: false,
      step: 'transferring',
      code: 'transfer_failed',
    });
  });
});
