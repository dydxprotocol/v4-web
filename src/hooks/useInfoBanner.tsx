import { STRING_KEYS } from '@/constants/localization';

import { Link } from '@/components/Link';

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

export const useInfoBanner = (): { infoBannerContent?: React.ReactNode } => {
  return { infoBannerContent: <MarketsDelistingBanner /> };
};
