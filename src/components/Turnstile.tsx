import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

import { logBonsaiError } from '@/bonsai/logs';
import styled, { css } from 'styled-components';

import { useAppSelector } from '@/state/appTypes';
import { AppTheme } from '@/state/appUiConfigs';
import { getAppTheme } from '@/state/appUiConfigsSelectors';
import { getSelectedLocale } from '@/state/localizationSelectors';

import { createTurnstileWidget, TURNSTILE_SITE_KEY, TurnstileWidget } from '@/lib/turnstile';

export type TurnstileHandle = {
  /**
   * Runs the bot check and resolves with a token for one request. Resolves with undefined if
   * there is no bot check (no site key) or no token could be had, and the request is then sent
   * without one: whether to refuse it is the indexer's decision.
   *
   * @throws if the widget left the page meanwhile, which is the user leaving. There is then no
   * request to send.
   */
  getToken: () => Promise<string | undefined>;
};

/**
 * Cloudflare's Turnstile widget. It takes up no room while it shows nothing, which is until a
 * challenge needs the user to do something. Once shown, it stays, with the outcome of the
 * challenge, until the next challenge starts.
 */
export const Turnstile = forwardRef<TurnstileHandle, { className?: string }>(
  ({ className }, ref) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const widgetRef = useRef<TurnstileWidget>();
    const [isInteractive, setIsInteractive] = useState(false);
    const [hasHeight, setHasHeight] = useState(false);
    const isLightTheme = useAppSelector(getAppTheme) === AppTheme.Light;
    const selectedLocale = useAppSelector(getSelectedLocale);

    // Whether the widget shows anything is read off its height, since Turnstile does not report
    // it: a widget that asked for a click goes on showing after the click, with the outcome.
    useEffect(() => {
      const container = containerRef.current;

      if (container == null || typeof ResizeObserver === 'undefined') {
        return undefined;
      }

      const observer = new ResizeObserver(() => setHasHeight(container.offsetHeight > 0));
      observer.observe(container);

      return () => observer.disconnect();
    }, []);

    useEffect(() => {
      if (TURNSTILE_SITE_KEY == null || containerRef.current == null) {
        return undefined;
      }

      const widget = createTurnstileWidget({
        siteKey: TURNSTILE_SITE_KEY,
        container: containerRef.current,
        theme: isLightTheme ? 'light' : 'dark',
        language: selectedLocale,
        onInteractiveChange: setIsInteractive,
      });
      widgetRef.current = widget;

      // Failing here is not the end of it: getToken tries again, and reports what it finds
      widget.prepare().catch(() => {});

      return () => {
        widgetRef.current = undefined;
        widget.remove();
      };
    }, [isLightTheme, selectedLocale]);

    useImperativeHandle(
      ref,
      () => ({
        getToken: async () => {
          const widget = widgetRef.current;

          if (widget == null) {
            return undefined;
          }

          try {
            return await widget.getToken();
          } catch (error) {
            if (widgetRef.current !== widget) {
              throw error;
            }
            logBonsaiError('Turnstile', 'No token from the bot check', { error });
            return undefined;
          }
        },
      }),
      []
    );

    if (TURNSTILE_SITE_KEY == null) {
      return null;
    }

    const isShown = isInteractive || hasHeight;

    return <$Container ref={containerRef} className={className} $isShown={isShown} />;
  }
);

// Out of the flow while there is nothing to show, so that it adds no gap to the layout it is in.
// In the flow, at the width it is given, for as long as the widget shows something.
const $Container = styled.div<{ $isShown: boolean }>`
  ${({ $isShown }) =>
    $isShown
      ? css`
          width: 100%;
        `
      : css`
          position: absolute;
        `}
`;
