import { afterEach, describe, expect, it, vi } from 'vitest';

import { getArcusServerTimeSeconds, getDydxEligibility, linkDydxAddress } from '../arcusApi';
import type { ArcusLinkRequest } from '../link';

const API_URL = 'https://api.arcus.test';
const DYDX_ADDRESS = 'dydx14mn06vs3fv7j5gpd4q0gtmlc38k325wfktvg4f';

const LINK_REQUEST: ArcusLinkRequest = {
  dydxAddress: DYDX_ADDRESS,
  address: '0x52908400098527886e0f7030069857d2e4169ee7',
  timestamp: 1797530000,
  publicKey: 'AybFwtGV/5GxShjbUaWHO8e8n1u9oWHssmbffdwzlCMT',
  signature: 'c2ln',
  signMode: 'direct',
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function mockFetch(response: Response | (() => Response)) {
  const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) =>
    typeof response === 'function' ? response() : response
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getDydxEligibility', () => {
  it('asks about the dYdX address and returns what Arcus reports', async () => {
    const fetchMock = mockFetch(
      jsonResponse(200, { dydxAddress: DYDX_ADDRESS, eligible: true, linked: false })
    );
    expect(await getDydxEligibility(API_URL, DYDX_ADDRESS)).toEqual({
      dydxAddress: DYDX_ADDRESS,
      eligible: true,
      linked: false,
    });
    expect(fetchMock.mock.calls[0]![0]).toEqual(
      `${API_URL}/v1/migration/dydxEligibility?dydxAddress=${DYDX_ADDRESS}`
    );
  });

  it('reports linking being switched off as unavailable', async () => {
    mockFetch(jsonResponse(503, { error: 'dYdX address linking is not available' }));
    await expect(getDydxEligibility(API_URL, DYDX_ADDRESS)).rejects.toMatchObject({
      code: 'unavailable',
    });
  });

  it('does not read a failed or malformed answer as eligible', async () => {
    mockFetch(jsonResponse(500, { error: 'boom' }));
    await expect(getDydxEligibility(API_URL, DYDX_ADDRESS)).rejects.toMatchObject({
      code: 'link_failed',
    });

    mockFetch(jsonResponse(200, { eligible: 'yes' }));
    await expect(getDydxEligibility(API_URL, DYDX_ADDRESS)).rejects.toMatchObject({
      code: 'link_failed',
    });
  });
});

describe('getArcusServerTimeSeconds', () => {
  it('converts the nanosecond server time to seconds', async () => {
    // Sent as a raw number: a nanosecond time does not survive JSON.stringify from a JS number
    mockFetch(
      new Response('{"timeNs":1797530000123456789}', {
        headers: { 'Content-Type': 'application/json' },
      })
    );
    expect(await getArcusServerTimeSeconds(API_URL)).toEqual(1797530000);
  });

  it('fails rather than returning a nonsense time', async () => {
    mockFetch(jsonResponse(200, {}));
    await expect(getArcusServerTimeSeconds(API_URL)).rejects.toThrow();
    mockFetch(jsonResponse(500, {}));
    await expect(getArcusServerTimeSeconds(API_URL)).rejects.toThrow();
  });
});

describe('linkDydxAddress', () => {
  it('posts the signed link and returns the result', async () => {
    const result = {
      dydxAddress: DYDX_ADDRESS,
      address: LINK_REQUEST.address,
      linkedAt: 1797530010000,
      accessGranted: true,
      alreadyHadAccess: false,
    };
    const fetchMock = mockFetch(jsonResponse(200, result));

    expect(await linkDydxAddress(API_URL, LINK_REQUEST)).toEqual(result);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toEqual(`${API_URL}/v1/migration/linkDydxAddress`);
    expect(init?.method).toEqual('POST');
    expect(JSON.parse(init?.body as string)).toEqual(LINK_REQUEST);
  });

  it.each([
    [403, 'address_blocked'],
    [409, 'linked_elsewhere'],
    [502, 'link_incomplete'],
    [503, 'unavailable'],
    [400, 'link_failed'],
    [401, 'link_failed'],
    [429, 'link_failed'],
    [500, 'link_failed'],
  ])('maps a %i response to %s', async (status, code) => {
    mockFetch(jsonResponse(status, { error: 'refused' }));
    await expect(linkDydxAddress(API_URL, LINK_REQUEST)).rejects.toMatchObject({ code });
  });

  it('still reports the failure when the error body is not JSON', async () => {
    mockFetch(new Response('<html>bad gateway</html>', { status: 502 }));
    await expect(linkDydxAddress(API_URL, LINK_REQUEST)).rejects.toMatchObject({
      code: 'link_incomplete',
    });
  });
});
