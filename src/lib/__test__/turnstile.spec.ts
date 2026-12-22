import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TurnstileApi } from '../turnstile';

type Turnstile = typeof import('../turnstile');
type RenderOptions = Parameters<TurnstileApi['render']>[1];

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

// Stands in for Turnstile's API: records the calls, and leaves the answers to the test, which
// gives them through the options a widget was rendered with
function fakeTurnstile() {
  const rendered: { container: HTMLElement; options: RenderOptions }[] = [];
  const calls: string[] = [];

  const api = {
    render: vi.fn((container: HTMLElement, options: RenderOptions) => {
      rendered.push({ container, options });
      calls.push('render');
      return `widget-${rendered.length}`;
    }),
    execute: vi.fn((widgetId: string) => {
      calls.push(`execute ${widgetId}`);
    }),
    reset: vi.fn((widgetId: string) => {
      calls.push(`reset ${widgetId}`);
    }),
    remove: vi.fn((widgetId: string) => {
      calls.push(`remove ${widgetId}`);
    }),
  } satisfies TurnstileApi;

  return {
    api,
    calls,
    rendered,
    // The options of the one widget the test rendered
    get options() {
      expect(rendered).toHaveLength(1);
      return rendered[0]!.options;
    },
  };
}

// The page as Turnstile's script leaves it, with or without its API
const page = window as unknown as { turnstile?: TurnstileApi };

// Lets promise callbacks run, without moving the clock
const settle = () => vi.advanceTimersByTimeAsync(0);

const turnstileScripts = () =>
  Array.from(document.head.querySelectorAll<HTMLScriptElement>('script')).filter((script) =>
    script.src.includes('turnstile')
  );

describe('turnstile', () => {
  let turnstile: Turnstile;
  let fake: ReturnType<typeof fakeTurnstile>;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    fake = fakeTurnstile();
    turnstile = await import('../turnstile');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    turnstileScripts().forEach((script) => script.remove());
    delete page.turnstile;
  });

  describe('TURNSTILE_SITE_KEY', () => {
    it.each([
      ['is the configured key', '0x4AAAAAAA-site-key', '0x4AAAAAAA-site-key'],
      ['is undefined when the key is empty', '', undefined],
    ])('%s', async (_name, configured, expected) => {
      vi.stubEnv('VITE_TURNSTILE_SITE_KEY', configured);
      vi.resetModules();

      expect((await import('../turnstile')).TURNSTILE_SITE_KEY).toBe(expected);
    });
  });

  describe('loadTurnstile', () => {
    // The script as the browser would have run it
    const finishLoading = ({ withApi = true }: { withApi?: boolean } = {}) => {
      if (withApi) {
        page.turnstile = fake.api;
      }
      turnstileScripts()[0]!.onload!(new Event('load'));
    };

    it('adds the script once and resolves with its API', async () => {
      const first = turnstile.loadTurnstile();
      const second = turnstile.loadTurnstile();

      expect(turnstileScripts()).toHaveLength(1);
      expect(turnstileScripts()[0]!.src).toBe(SCRIPT_URL);
      expect(turnstileScripts()[0]!.async).toBe(true);

      finishLoading();

      expect(await first).toBe(fake.api);
      expect(await second).toBe(fake.api);
      expect(await turnstile.loadTurnstile()).toBe(fake.api);
      expect(turnstileScripts()).toHaveLength(1);
    });

    it('uses an API that is already on the page', async () => {
      page.turnstile = fake.api;

      expect(await turnstile.loadTurnstile()).toBe(fake.api);
      expect(turnstileScripts()).toHaveLength(0);
    });

    it('fails when the script cannot be loaded, and tries again on the next call', async () => {
      const failed = turnstile.loadTurnstile();
      turnstileScripts()[0]!.onerror!(new Event('error'));

      await expect(failed).rejects.toThrow('Turnstile script failed to load');
      expect(turnstileScripts()).toHaveLength(0);

      const retried = turnstile.loadTurnstile();
      expect(turnstileScripts()).toHaveLength(1);
      finishLoading();

      expect(await retried).toBe(fake.api);
    });

    it('fails when the script does not load in time', async () => {
      const failed = turnstile.loadTurnstile();
      const assertion = expect(failed).rejects.toThrow('Turnstile script did not load in time');

      await vi.advanceTimersByTimeAsync(9_999);
      expect(turnstileScripts()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);

      await assertion;
      expect(turnstileScripts()).toHaveLength(0);
    });

    it('fails when the script loads without an API', async () => {
      const failed = turnstile.loadTurnstile();
      finishLoading({ withApi: false });

      await expect(failed).rejects.toThrow('Turnstile script loaded without its API');
    });

    it('does not fail later for a script that loaded in time', async () => {
      const loaded = turnstile.loadTurnstile();
      finishLoading();
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await loaded).toBe(fake.api);
      expect(turnstileScripts()).toHaveLength(1);
    });
  });

  describe('createTurnstileWidget', () => {
    let container: HTMLElement;
    let onInteractiveChange: ReturnType<typeof vi.fn>;

    const createWidget = () =>
      turnstile.createTurnstileWidget({
        siteKey: 'site-key',
        container,
        theme: 'dark',
        language: 'ja',
        onInteractiveChange,
      });

    beforeEach(() => {
      page.turnstile = fake.api;
      container = document.createElement('div');
      onInteractiveChange = vi.fn();
    });

    it('prepare renders the widget without running a challenge', async () => {
      const widget = createWidget();

      await widget.prepare();
      await widget.prepare();

      expect(fake.calls).toEqual(['render']);
      expect(fake.rendered[0]!.container).toBe(container);
      expect(fake.options).toMatchObject({
        sitekey: 'site-key',
        theme: 'dark',
        language: 'ja',
        size: 'flexible',
        execution: 'execute',
        appearance: 'interaction-only',
        retry: 'never',
        'refresh-expired': 'never',
        'refresh-timeout': 'never',
        'response-field': false,
      });
    });

    it('getToken runs a challenge and resolves with its token', async () => {
      const widget = createWidget();
      await widget.prepare();

      const token = widget.getToken();
      await settle();

      expect(fake.calls).toEqual(['render', 'execute widget-1']);
      fake.options.callback('token-1');

      expect(await token).toBe('token-1');
    });

    it('getToken renders a widget that was not prepared', async () => {
      const token = createWidget().getToken();
      await settle();

      expect(fake.calls).toEqual(['render', 'execute widget-1']);
      fake.options.callback('token-1');

      expect(await token).toBe('token-1');
    });

    it('renders once when prepared and asked for a token together', async () => {
      const widget = createWidget();

      const prepared = widget.prepare();
      const token = widget.getToken();
      await settle();

      expect(fake.calls).toEqual(['render', 'execute widget-1']);
      fake.options.callback('token-1');
      await prepared;
      await token;
    });

    it('resets the widget before each challenge after the first', async () => {
      const widget = createWidget();

      const first = widget.getToken();
      await settle();
      fake.options.callback('token-1');
      expect(await first).toBe('token-1');

      const second = widget.getToken();
      await settle();
      expect(fake.calls).toEqual([
        'render',
        'execute widget-1',
        'reset widget-1',
        'execute widget-1',
      ]);
      fake.options.callback('token-2');
      expect(await second).toBe('token-2');
    });

    it('runs one challenge at a time and gives each call a token of its own', async () => {
      const widget = createWidget();

      const first = widget.getToken();
      const second = widget.getToken();
      const third = widget.getToken();
      await settle();

      expect(fake.api.execute).toHaveBeenCalledTimes(1);
      fake.options.callback('token-1');
      expect(await first).toBe('token-1');
      await settle();

      expect(fake.api.execute).toHaveBeenCalledTimes(2);
      fake.options.callback('token-2');
      expect(await second).toBe('token-2');
      await settle();

      expect(fake.api.execute).toHaveBeenCalledTimes(3);
      fake.options.callback('token-3');
      expect(await third).toBe('token-3');
    });

    it('ignores an answer that no call is waiting for', async () => {
      const widget = createWidget();
      await widget.prepare();

      fake.options.callback('stray-token');
      expect(fake.options['error-callback']('stray-error')).toBe(true);
      fake.options['timeout-callback']();
      fake.options['before-interactive-callback']();

      expect(fake.calls).toEqual(['render']);
      expect(onInteractiveChange).not.toHaveBeenCalled();

      const token = widget.getToken();
      await settle();
      fake.options.callback('token-1');
      expect(await token).toBe('token-1');
    });

    describe('a challenge that fails', () => {
      it.each([
        [
          'with an error',
          (options: RenderOptions) => options['error-callback']('110200'),
          'Turnstile challenge failed: 110200',
        ],
        [
          'with an error that has no code',
          (options: RenderOptions) => options['error-callback'](),
          'Turnstile challenge failed',
        ],
        [
          'because the user did not solve it in time',
          (options: RenderOptions) => options['timeout-callback'](),
          'Turnstile challenge was not solved in time',
        ],
        [
          'because the browser is not supported',
          (options: RenderOptions) => options['unsupported-callback'](),
          'Turnstile does not support this browser',
        ],
      ])('%s rejects, and the next call runs a new one', async (_name, fail, message) => {
        const widget = createWidget();

        const failed = widget.getToken();
        const assertion = expect(failed).rejects.toThrow(message);
        await settle();
        fail(fake.options);
        await assertion;

        const token = widget.getToken();
        await settle();
        fake.options.callback('token-2');

        expect(await token).toBe('token-2');
        // The failure is cleared at once, and again before the next run
        expect(fake.calls).toEqual([
          'render',
          'execute widget-1',
          'reset widget-1',
          'reset widget-1',
          'execute widget-1',
        ]);
      });

      it('tells Turnstile that the error was handled', async () => {
        const failed = createWidget().getToken();
        const assertion = expect(failed).rejects.toThrow();
        await settle();

        expect(fake.options['error-callback']('300030')).toBe(true);
        await assertion;
      });

      it('rejects when the challenge cannot be started', async () => {
        fake.api.execute.mockImplementationOnce(() => {
          throw new Error('nothing to execute');
        });

        await expect(createWidget().getToken()).rejects.toThrow(
          'Turnstile challenge could not start: nothing to execute'
        );
      });

      it('rejects when the widget cannot be rendered', async () => {
        fake.api.render.mockReturnValueOnce(undefined as any);

        await expect(createWidget().getToken()).rejects.toThrow(
          'Turnstile widget could not be rendered'
        );
      });

      it('rejects when Turnstile cannot be loaded, and loads it for the next call', async () => {
        delete page.turnstile;
        const widget = createWidget();

        const failed = widget.getToken();
        const assertion = expect(failed).rejects.toThrow('Turnstile script failed to load');
        await settle();
        turnstileScripts()[0]!.onerror!(new Event('error'));
        await assertion;

        const token = widget.getToken();
        await settle();
        page.turnstile = fake.api;
        turnstileScripts()[0]!.onload!(new Event('load'));
        await settle();
        fake.options.callback('token-1');

        expect(await token).toBe('token-1');
      });
    });

    describe('a challenge that does not answer', () => {
      it('rejects after 20 seconds', async () => {
        const failed = createWidget().getToken();
        const assertion = expect(failed).rejects.toThrow(
          'Turnstile challenge did not answer in time'
        );
        let isSettled = false;
        failed
          .catch(() => {})
          .finally(() => {
            isSettled = true;
          });

        await vi.advanceTimersByTimeAsync(19_999);
        expect(isSettled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        await assertion;
        expect(fake.calls).toEqual(['render', 'execute widget-1', 'reset widget-1']);
      });

      it('waits as long as it takes while the user is asked to act', async () => {
        const token = createWidget().getToken();
        await vi.advanceTimersByTimeAsync(19_000);

        fake.options['before-interactive-callback']();
        await vi.advanceTimersByTimeAsync(10 * 60_000);
        fake.options.callback('token-1');

        expect(await token).toBe('token-1');
      });

      it('rejects 20 seconds after the user has acted', async () => {
        const failed = createWidget().getToken();
        const assertion = expect(failed).rejects.toThrow(
          'Turnstile challenge did not answer in time'
        );
        let isSettled = false;
        failed
          .catch(() => {})
          .finally(() => {
            isSettled = true;
          });
        await settle();

        fake.options['before-interactive-callback']();
        await vi.advanceTimersByTimeAsync(60_000);
        fake.options['after-interactive-callback']();
        await vi.advanceTimersByTimeAsync(19_999);
        expect(isSettled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        await assertion;
      });

      it('does not fail a later challenge for an earlier one that answered', async () => {
        const widget = createWidget();

        const first = widget.getToken();
        await vi.advanceTimersByTimeAsync(15_000);
        fake.options.callback('token-1');
        await first;

        const second = widget.getToken();
        await vi.advanceTimersByTimeAsync(15_000);
        fake.options.callback('token-2');

        expect(await second).toBe('token-2');
      });
    });

    describe('onInteractiveChange', () => {
      it('reports when the user is asked to act and when that is over', async () => {
        const token = createWidget().getToken();
        await settle();

        fake.options['before-interactive-callback']();
        expect(onInteractiveChange.mock.calls).toEqual([[true]]);

        fake.options['after-interactive-callback']();
        expect(onInteractiveChange.mock.calls).toEqual([[true], [false]]);

        fake.options.callback('token-1');
        await token;
        expect(onInteractiveChange.mock.calls).toEqual([[true], [false]]);
      });

      it.each([
        ['is solved', (options: RenderOptions) => options.callback('token-1')],
        ['fails', (options: RenderOptions) => options['error-callback']('110600')],
        ['times out', (options: RenderOptions) => options['timeout-callback']()],
      ])('reports that it is over when the challenge %s', async (_name, end) => {
        const token = createWidget().getToken();
        token.catch(() => {});
        await settle();

        fake.options['before-interactive-callback']();
        end(fake.options);

        expect(onInteractiveChange.mock.calls).toEqual([[true], [false]]);
      });

      it('reports that it is over when the widget is removed', async () => {
        const widget = createWidget();
        const token = widget.getToken();
        token.catch(() => {});
        await settle();

        fake.options['before-interactive-callback']();
        widget.remove();

        expect(onInteractiveChange.mock.calls).toEqual([[true], [false]]);
      });
    });

    describe('remove', () => {
      it('takes the widget off the page, once', async () => {
        const widget = createWidget();
        await widget.prepare();

        widget.remove();
        widget.remove();

        expect(fake.calls).toEqual(['render', 'remove widget-1']);
      });

      it('fails the challenge under way and those waiting for it', async () => {
        const widget = createWidget();
        const first = widget.getToken();
        const second = widget.getToken();
        const assertions = [
          expect(first).rejects.toThrow('Turnstile widget was removed'),
          expect(second).rejects.toThrow('Turnstile widget was removed'),
        ];
        await settle();

        widget.remove();

        await Promise.all(assertions);
        // Removed, not reset: the widget is gone
        expect(fake.calls).toEqual(['render', 'execute widget-1', 'remove widget-1']);
      });

      it('fails a call made after it', async () => {
        const widget = createWidget();
        await widget.prepare();
        widget.remove();

        await expect(widget.getToken()).rejects.toThrow('Turnstile widget was removed');
        await expect(widget.prepare()).rejects.toThrow('Turnstile widget was removed');
        expect(fake.api.execute).not.toHaveBeenCalled();
      });

      it('renders nothing when Turnstile loads after it', async () => {
        delete page.turnstile;
        const widget = createWidget();

        const prepared = widget.prepare();
        const assertion = expect(prepared).rejects.toThrow('Turnstile widget was removed');
        widget.remove();
        page.turnstile = fake.api;
        turnstileScripts()[0]!.onload!(new Event('load'));

        await assertion;
        expect(fake.calls).toEqual([]);
      });

      it('ignores an answer that comes after it', async () => {
        const widget = createWidget();
        const token = widget.getToken();
        const assertion = expect(token).rejects.toThrow('Turnstile widget was removed');
        await settle();

        widget.remove();
        fake.options.callback('late-token');
        fake.options['error-callback']('late-error');

        await assertion;
        expect(fake.api.reset).not.toHaveBeenCalled();
      });
    });
  });
});
