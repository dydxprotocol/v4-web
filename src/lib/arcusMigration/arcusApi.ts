import { ArcusMigrationError, ArcusMigrationErrorCode } from './errors';
import type { ArcusLinkRequest } from './link';

export type DydxEligibility = {
  dydxAddress: string;
  // Whether this dYdX address may link to an Arcus address
  eligible: boolean;
  // Whether it already has. Which address it linked to is not disclosed.
  linked: boolean;
};

export type ArcusLinkResponse = {
  dydxAddress: string;
  address: string;
  // Epoch milliseconds
  linkedAt: number;
  accessGranted: boolean;
  alreadyHadAccess: boolean;
};

const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function readErrorMessage(response: Response): Promise<string | undefined> {
  try {
    const body = await response.json();
    return typeof body?.error === 'string' ? body.error : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether `dydxAddress` may link to an Arcus address. Throws `unavailable` when linking is
 * switched off on Arcus, which is how the migration is turned off without a release here.
 */
export async function getDydxEligibility(
  apiUrl: string,
  dydxAddress: string
): Promise<DydxEligibility> {
  const response = await fetch(
    `${apiUrl}/v1/migration/dydxEligibility?dydxAddress=${encodeURIComponent(dydxAddress)}`
  );
  if (!response.ok) {
    throw new ArcusMigrationError(
      response.status === 503 ? 'unavailable' : 'link_failed',
      `eligibility ${response.status}: ${(await readErrorMessage(response)) ?? ''}`
    );
  }
  const body = await response.json();
  if (typeof body?.eligible !== 'boolean' || typeof body?.linked !== 'boolean') {
    throw new ArcusMigrationError('link_failed', 'malformed eligibility response');
  }
  return { dydxAddress, eligible: body.eligible, linked: body.linked };
}

/**
 * The Arcus server's time in Unix seconds. The link has to be signed with a timestamp within a
 * few minutes of this, which a device with a wrong clock would otherwise fail.
 */
export async function getArcusServerTimeSeconds(apiUrl: string): Promise<number> {
  const response = await fetch(`${apiUrl}/v1/time`);
  if (!response.ok) throw new Error(`time ${response.status}`);
  const body = await response.json();
  // Nanoseconds do not fit a double exactly, but the error is far below a second
  const seconds = Math.floor(Number(body?.timeNs) / 1e9);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new Error('malformed time response');
  return seconds;
}

const LINK_ERROR_BY_STATUS: Record<number, ArcusMigrationErrorCode> = {
  // Arcus answers 403 both for a dYdX address that is not eligible and for an Arcus address it
  // will not link to. Callers check eligibility before linking, which leaves the second.
  403: 'address_blocked',
  409: 'linked_elsewhere',
  502: 'link_incomplete',
  503: 'unavailable',
};

/**
 * Submits a signed link. Resolves once the Arcus address has been granted perps access (or
 * already had it). Sending the same link again is safe.
 *
 * Only call this for a dYdX address that `getDydxEligibility` reports as eligible.
 */
export async function linkDydxAddress(
  apiUrl: string,
  request: ArcusLinkRequest
): Promise<ArcusLinkResponse> {
  const response = await fetch(`${apiUrl}/v1/migration/linkDydxAddress`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(request),
  });
  if (response.ok) {
    return response.json();
  }
  throw new ArcusMigrationError(
    LINK_ERROR_BY_STATUS[response.status] ?? 'link_failed',
    `link ${response.status}: ${(await readErrorMessage(response)) ?? ''}`
  );
}
