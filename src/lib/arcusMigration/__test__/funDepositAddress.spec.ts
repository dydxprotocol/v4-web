import { getAddress } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { requestArcusPerpsDepositAddress } from '../funDepositAddress';

const ARCUS_ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const DEPOSIT_ADDRESS = '0xde709f2102306220921060314715629080e2fb77';

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function mockFetch(response: Response) {
  const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const request = () =>
  requestArcusPerpsDepositAddress({ apiKey: 'test-key', arcusAddress: ARCUS_ADDRESS });

describe('requestArcusPerpsDepositAddress', () => {
  it('asks Fun for an address that deposits USDG into the Arcus perps account', async () => {
    const fetchMock = mockFetch(jsonResponse(200, { depositAddr: DEPOSIT_ADDRESS }));

    expect(await request()).toEqual(getAddress(DEPOSIT_ADDRESS));

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toEqual('https://api.fun.xyz/v1/eoa');
    expect(init?.method).toEqual('POST');
    expect(new Headers(init?.headers).get('X-Api-Key')).toEqual('test-key');

    const body = JSON.parse(init?.body as string);
    expect(body).toMatchObject({
      // Robinhood Chain, USDG, deposited into perps
      toChainId: '4663',
      toTokenAddress: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
      actionType: 'MALLARD_PERPS',
      // The Arcus account is both who the deposit is for and the Fun user it is filed under
      recipientAddr: ARCUS_ADDRESS,
      userId: ARCUS_ADDRESS,
    });
    expect(body.clientMetadata.selectedPaymentMethodInfo.paymentMethod).toEqual('token_transfer');
  });

  it('returns the address checksummed, as the withdrawal form requires', async () => {
    mockFetch(jsonResponse(200, { depositAddr: '0x52908400098527886e0f7030069857d2e4169ee7' }));
    expect(await request()).toEqual('0x52908400098527886E0F7030069857D2E4169EE7');
  });

  it('stops when Fun flags the account', async () => {
    mockFetch(jsonResponse(200, { depositAddr: DEPOSIT_ADDRESS, blocked: true }));
    await expect(request()).rejects.toMatchObject({ code: 'address_blocked' });
  });

  it.each([
    ['no address', {}],
    ['a null address', { depositAddr: null }],
    ['an empty address', { depositAddr: '' }],
    ['a truncated address', { depositAddr: '0xde709f21' }],
    ['the zero address', { depositAddr: '0x0000000000000000000000000000000000000000' }],
    ['a Solana address only', { solanaAddr: '4Nd1mY5cS3P1Zx8xq3jz3n9vD1YzYqgL8d8cQ1w2e3r4' }],
  ])('never returns somewhere to send funds when Fun returns %s', async (_name, body) => {
    mockFetch(jsonResponse(200, body));
    await expect(request()).rejects.toMatchObject({ code: 'deposit_address_failed' });
  });

  it('fails on an error response or a body that is not JSON', async () => {
    mockFetch(jsonResponse(403, { errorMsg: 'Invalid API key' }));
    await expect(request()).rejects.toMatchObject({ code: 'deposit_address_failed' });

    mockFetch(new Response('<html></html>', { status: 200 }));
    await expect(request()).rejects.toMatchObject({ code: 'deposit_address_failed' });
  });

  it('fails when the request cannot be made', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );
    await expect(request()).rejects.toMatchObject({ code: 'deposit_address_failed' });
  });

  it('does not ask Fun about an address that is not an EVM address', async () => {
    const fetchMock = mockFetch(jsonResponse(200, { depositAddr: DEPOSIT_ADDRESS }));
    await expect(
      requestArcusPerpsDepositAddress({ apiKey: 'test-key', arcusAddress: 'dydx1abc' })
    ).rejects.toMatchObject({ code: 'invalid_arcus_address' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
