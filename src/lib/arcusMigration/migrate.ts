import {
  ArcusLinkResponse,
  getArcusServerTimeSeconds,
  linkDydxAddress,
} from '@/lib/arcusMigration/arcusApi';
import {
  ArcusMigrationError,
  ArcusMigrationErrorCode,
  isArcusMigrationError,
} from '@/lib/arcusMigration/errors';
import { requestArcusPerpsDepositAddress } from '@/lib/arcusMigration/funDepositAddress';
import { signArcusLink } from '@/lib/arcusMigration/link';

export type ArcusMigrationStep = 'linking' | 'preparing' | 'transferring';

export type ArcusMigrationOutcome =
  | { success: true; depositAddress: string }
  | {
      success: false;
      // The step that failed. Funds can only have moved if it is 'transferring'.
      step: ArcusMigrationStep;
      code: ArcusMigrationErrorCode;
      error: unknown;
      // Why the withdrawal failed, when it said
      transferErrorMessage?: string;
    };

// What the migration reaches outside for. Tests replace these.
export type ArcusMigrationDeps = {
  getArcusServerTimeSeconds: typeof getArcusServerTimeSeconds;
  signArcusLink: typeof signArcusLink;
  linkDydxAddress: typeof linkDydxAddress;
  requestArcusPerpsDepositAddress: typeof requestArcusPerpsDepositAddress;
  nowSeconds: () => number;
};

const defaultDeps: ArcusMigrationDeps = {
  getArcusServerTimeSeconds,
  signArcusLink,
  linkDydxAddress,
  requestArcusPerpsDepositAddress,
  nowSeconds: () => Math.floor(Date.now() / 1000),
};

const FALLBACK_CODE_BY_STEP: Record<ArcusMigrationStep, ArcusMigrationErrorCode> = {
  linking: 'link_failed',
  preparing: 'deposit_address_failed',
  transferring: 'transfer_failed',
};

/**
 * Migrates funds to Arcus, in three steps that run strictly in order:
 *
 *  1. Link the dYdX account to the Arcus address. This is what gives the Arcus address access,
 *     and it is where Arcus screens the address. First, so that both have happened before any
 *     funds leave.
 *  2. Ask for the deposit address that forwards funds into the Arcus address's perps account.
 *  3. Withdraw to that address.
 *
 * `executeWithdraw` is only ever called after steps 1 and 2 have both succeeded, and only with
 * the address step 2 returned. Steps 1 and 2 move nothing and are safe to repeat.
 */
export async function runArcusMigration(
  {
    apiUrl,
    funApiKey,
    dydxAddress,
    arcusAddress,
    chainId,
    privateKey,
    isEligible,
    executeWithdraw,
    onStep,
    onLinked,
  }: {
    apiUrl: string | undefined;
    funApiKey: string | undefined;
    dydxAddress: string | undefined;
    arcusAddress: string | undefined;
    // The dYdX chain the account is on, which the link is bound to
    chainId: string;
    // The dYdX account's key, if it is available to sign with
    privateKey: Uint8Array | null | undefined;
    // What Arcus last reported about this dYdX address
    isEligible: boolean | undefined;
    executeWithdraw: (options: {
      destinationAddress: string;
      arcusMigration: { arcusAddress: string; depositAddress: string };
    }) => Promise<{ success: boolean; errorMessage?: string }>;
    onStep?: (step: ArcusMigrationStep) => void;
    onLinked?: (link: ArcusLinkResponse) => void;
  },
  deps: ArcusMigrationDeps = defaultDeps
): Promise<ArcusMigrationOutcome> {
  // Where the migration has got to, so that a failure can be attributed to its step
  const progress: { step: ArcusMigrationStep } = { step: 'linking' };
  const enter = (next: ArcusMigrationStep) => {
    progress.step = next;
    onStep?.(next);
  };
  let transferErrorMessage: string | undefined;

  try {
    enter('linking');
    if (!apiUrl || !funApiKey) throw new ArcusMigrationError('unavailable', 'not configured');
    if (!arcusAddress) throw new ArcusMigrationError('invalid_arcus_address');
    if (!isEligible) throw new ArcusMigrationError('not_eligible');
    if (!dydxAddress || !privateKey) throw new ArcusMigrationError('missing_key');

    // The link is only accepted with a timestamp close to Arcus's clock, so prefer that clock
    // to this device's
    const timestamp = await deps.getArcusServerTimeSeconds(apiUrl).catch(() => deps.nowSeconds());
    const linkRequest = await deps.signArcusLink({
      privateKey,
      dydxAddress,
      arcusAddress,
      chainId,
      timestamp,
    });
    const link = await deps.linkDydxAddress(apiUrl, linkRequest);
    onLinked?.(link);

    enter('preparing');
    const depositAddress = await deps.requestArcusPerpsDepositAddress({
      apiKey: funApiKey,
      arcusAddress,
    });

    enter('transferring');
    const result = await executeWithdraw({
      destinationAddress: depositAddress,
      arcusMigration: { arcusAddress, depositAddress },
    });
    if (!result.success) {
      transferErrorMessage = result.errorMessage;
      throw new ArcusMigrationError('transfer_failed', result.errorMessage);
    }
    return { success: true, depositAddress };
  } catch (error) {
    return {
      success: false,
      step: progress.step,
      code: isArcusMigrationError(error) ? error.code : FALLBACK_CODE_BY_STEP[progress.step],
      error,
      transferErrorMessage,
    };
  }
}
