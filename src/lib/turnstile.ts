/**
 * Cloudflare Turnstile, the bot check the indexer asks for before it sends a sign-in email.
 *
 * A widget gives one token per challenge, and the indexer accepts a token once, so every request
 * takes a new token from `getToken`.
 */

const TURNSTILE_SCRIPT_URL =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

const SCRIPT_LOAD_TIMEOUT_MS = 10_000;

// How long a challenge may go without an answer while it asks nothing of the user. One that
// waits for the user has Turnstile's own timeout.
const CHALLENGE_TIMEOUT_MS = 20_000;

/** The site key of the Turnstile widget. Without one there is no bot check. */
export const TURNSTILE_SITE_KEY: string | undefined =
  import.meta.env.VITE_TURNSTILE_SITE_KEY || undefined;

type TurnstileRenderOptions = {
  sitekey: string;
  theme: 'light' | 'dark';
  language: string;
  size: 'flexible';
  execution: 'execute';
  appearance: 'interaction-only';
  retry: 'never';
  'refresh-expired': 'never';
  'refresh-timeout': 'never';
  'response-field': false;
  callback: (token: string) => void;
  'error-callback': (errorCode?: string) => boolean;
  'timeout-callback': () => void;
  'unsupported-callback': () => void;
  'before-interactive-callback': () => void;
  'after-interactive-callback': () => void;
};

// The part of Turnstile's API that is used here
export type TurnstileApi = {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string | null | undefined;
  execute: (widgetId: string) => void;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
};

// What Turnstile's script puts on the page. Read through here because a dependency
// (@marsidev/react-turnstile, by way of Privy) types window.turnstile after an older API.
const getLoadedTurnstile = () =>
  (window as unknown as { turnstile?: TurnstileApi }).turnstile ?? undefined;

let turnstileApi: Promise<TurnstileApi> | undefined;

/**
 * Loads Turnstile's script, once. A load that fails is tried again by the next call.
 */
export function loadTurnstile(): Promise<TurnstileApi> {
  turnstileApi ??= new Promise<TurnstileApi>((resolve, reject) => {
    const alreadyLoaded = getLoadedTurnstile();

    if (alreadyLoaded != null) {
      resolve(alreadyLoaded);
      return;
    }

    const script = document.createElement('script');
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const fail = (reason: string) => {
      clearTimeout(timeout);
      script.remove();
      turnstileApi = undefined;
      reject(new Error(reason));
    };

    timeout = setTimeout(
      () => fail('Turnstile script did not load in time'),
      SCRIPT_LOAD_TIMEOUT_MS
    );

    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const loaded = getLoadedTurnstile();

      if (loaded == null) {
        fail('Turnstile script loaded without its API');
        return;
      }
      clearTimeout(timeout);
      resolve(loaded);
    };
    script.onerror = () => fail('Turnstile script failed to load');

    document.head.appendChild(script);
  });

  return turnstileApi;
}

export type TurnstileWidget = {
  /**
   * Loads Turnstile and puts the widget in its container, without running a challenge, so that
   * the first token does not have to wait for it.
   */
  prepare: () => Promise<void>;
  /**
   * Runs a challenge and resolves with its token. Calls made meanwhile wait their turn, and each
   * gets a token of its own.
   *
   * @throws if no token was issued: Turnstile could not be loaded, the challenge failed or timed
   * out, or the widget was removed.
   */
  getToken: () => Promise<string>;
  /** Takes the widget off the page. A challenge under way fails. */
  remove: () => void;
};

export function createTurnstileWidget({
  siteKey,
  container,
  theme,
  language,
  onInteractiveChange,
}: {
  siteKey: string;
  container: HTMLElement;
  theme: 'light' | 'dark';
  language: string;
  /** Called when the widget starts and stops asking something of the user. */
  onInteractiveChange?: (isInteractive: boolean) => void;
}): TurnstileWidget {
  let turnstile: TurnstileApi | undefined;
  let widgetId: string | undefined;
  let isRemoved = false;
  let hasRun = false;
  let isInteractive = false;
  let challenge: { resolve: (token: string) => void; reject: (error: Error) => void } | undefined;
  let challengeTimeout: ReturnType<typeof setTimeout> | undefined;
  // The last call to getToken, which the next one waits for
  let lastRun: Promise<unknown> = Promise.resolve();

  const setInteractive = (next: boolean) => {
    if (next !== isInteractive) {
      isInteractive = next;
      onInteractiveChange?.(next);
    }
  };

  const startChallengeTimeout = () => {
    clearTimeout(challengeTimeout);
    challengeTimeout = setTimeout(
      () => failChallenge('Turnstile challenge did not answer in time'),
      CHALLENGE_TIMEOUT_MS
    );
  };

  const endChallenge = () => {
    clearTimeout(challengeTimeout);
    const ended = challenge;
    challenge = undefined;
    setInteractive(false);
    return ended;
  };

  const failChallenge = (reason: string) => {
    const failed = endChallenge();
    if (failed == null) {
      return;
    }
    // Clears what the widget shows of the failure
    if (turnstile != null && widgetId != null && !isRemoved) {
      try {
        turnstile.reset(widgetId);
      } catch {
        // The challenge has failed either way
      }
    }
    failed.reject(new Error(reason));
  };

  const render = async (): Promise<{ api: TurnstileApi; id: string }> => {
    const api = await loadTurnstile();

    if (isRemoved) {
      throw new Error('Turnstile widget was removed');
    }

    if (widgetId == null) {
      const id = api.render(container, {
        sitekey: siteKey,
        theme,
        language,
        size: 'flexible',
        // A challenge runs when a token is asked for, and shows only if it needs the user
        execution: 'execute',
        appearance: 'interaction-only',
        // A failed challenge is reported, and the next request runs a new one
        retry: 'never',
        'refresh-expired': 'never',
        'refresh-timeout': 'never',
        'response-field': false,
        callback: (token) => endChallenge()?.resolve(token),
        'error-callback': (errorCode) => {
          failChallenge(`Turnstile challenge failed${errorCode ? `: ${errorCode}` : ''}`);
          // Handled here, so Turnstile does not report it in the console as well
          return true;
        },
        'timeout-callback': () => failChallenge('Turnstile challenge was not solved in time'),
        'unsupported-callback': () => failChallenge('Turnstile does not support this browser'),
        'before-interactive-callback': () => {
          if (challenge != null) {
            clearTimeout(challengeTimeout);
            setInteractive(true);
          }
        },
        'after-interactive-callback': () => {
          if (challenge != null) {
            setInteractive(false);
            startChallengeTimeout();
          }
        },
      });

      if (id == null) {
        throw new Error('Turnstile widget could not be rendered');
      }

      turnstile = api;
      widgetId = id;
    }

    return { api, id: widgetId };
  };

  const runChallenge = async (): Promise<string> => {
    const { api, id } = await render();

    return new Promise<string>((resolve, reject) => {
      challenge = { resolve, reject };
      startChallengeTimeout();

      try {
        // A widget that has run holds its last token until it is reset
        if (hasRun) {
          api.reset(id);
        }
        hasRun = true;
        api.execute(id);
      } catch (error) {
        failChallenge(`Turnstile challenge could not start: ${error?.message ?? error}`);
      }
    });
  };

  return {
    prepare: async () => {
      await render();
    },

    getToken: () => {
      const run = lastRun.then(runChallenge, runChallenge);
      lastRun = run.catch(() => {});
      return run;
    },

    remove: () => {
      if (isRemoved) {
        return;
      }
      isRemoved = true;
      endChallenge()?.reject(new Error('Turnstile widget was removed'));

      if (turnstile != null && widgetId != null) {
        try {
          turnstile.remove(widgetId);
        } catch {
          // Already gone
        }
      }
    },
  };
}
