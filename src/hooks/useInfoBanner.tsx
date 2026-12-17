import { DialogTypes } from '@/constants/dialogs';
import { STRING_KEYS } from '@/constants/localization';

import { Link } from '@/components/Link';

import { useAppDispatch } from '@/state/appTypes';
import { openDialog } from '@/state/dialogs';

import { useArcusMigrationEligibility } from './arcusMigration/useArcusMigration';
import { useStringGetter } from './useStringGetter';

const MarketsDelistingBanner = () => {
  const stringGetter = useStringGetter();

  return (
    <div className="row">
      <span>
        Markets delisting notice: Low-activity markets to be set into Final Settlement December 18,
        2026{' '}
      </span>
      <Link
        isAccent
        tw="ml-1 whitespace-nowrap"
        href="https://dydx.forum/t/drc-wind-down-27-dead-and-low-activity-markets/5411/3"
      >
        {stringGetter({ key: STRING_KEYS.LEARN_MORE })} →
      </Link>
    </div>
  );
};

const ArcusMigrationBanner = () => {
  const dispatch = useAppDispatch();

  return (
    <div className="row">
      <span>Your dYdX trading history gives you access to Arcus. Move your funds in one step.</span>
      <button
        type="button"
        tw="ml-1 whitespace-nowrap text-color-accent"
        onClick={() => dispatch(openDialog(DialogTypes.ArcusMigration({})))}
      >
        Migrate to Arcus →
      </button>
    </div>
  );
};

export const useInfoBanner = (): { infoBannerContent?: React.ReactNode } => {
  // Offered only to an account that can complete it: the migration is configured, the connected
  // wallet can be used on Arcus, and Arcus reports the dYdX account as eligible.
  const { data: arcusEligibility } = useArcusMigrationEligibility();
  if (arcusEligibility?.eligible) {
    return { infoBannerContent: <ArcusMigrationBanner /> };
  }

  return { infoBannerContent: <MarketsDelistingBanner /> };
};
