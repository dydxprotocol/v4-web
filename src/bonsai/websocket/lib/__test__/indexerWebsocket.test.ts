import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IndexerWebsocket } from '../indexerWebsocket';

vi.mock('@/bonsai/logs', () => ({
  BONSAI_DETAILED_LOGS: false,
  logBonsaiError: vi.fn(),
  logBonsaiInfo: vi.fn(),
  LONG_REQUEST_LOG_THRESHOLD_MS: 1000,
  OBVIOUSLY_TOO_LONG_REQUEST_LOG_THRESHOLD_MS: 5000,
  REQUEST_TIME_SAMPLE_RATE: 0,
}));

const sockets: FakeSocket[] = [];

class FakeSocket {
  static readonly OPEN = 1;

  readyState = 0;

  onopen?: () => void;

  onclose?: (event: { code: number }) => void;

  onmessage?: (event: { data: string }) => void;

  close = vi.fn();

  constructor() {
    sockets.push(this);
  }

  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }

  receive(id: number) {
    this.onmessage?.({
      data: JSON.stringify({ type: 'unsubscribed', channel: 'v4_markets', message_id: id }),
    });
  }
}

describe('IndexerWebsocket message gap recovery', () => {
  let indexer: IndexerWebsocket;
  let first: FakeSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    indexer = new IndexerWebsocket('wss://example.invalid');
    first = sockets[0]!;
    first.open();
    first.receive(1);
    first.receive(3);
  });

  afterEach(() => {
    indexer.teardown();
    sockets.length = 0;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('does not close a connecting replacement when the old gap expires', () => {
    vi.advanceTimersByTime(28_900);
    first.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(100);
    expect(sockets[1]!.close).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(2);
  });

  it('respects the reconnect delay when the old gap expires during backoff', () => {
    vi.advanceTimersByTime(29_900);
    first.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(100);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(900);
    expect(sockets).toHaveLength(2);
  });

  it('still restarts an open socket with an unresolved gap', () => {
    vi.advanceTimersByTime(30_000);
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(2);
  });

  it('keeps the socket if the missing message arrives', () => {
    first.receive(2);
    vi.advanceTimersByTime(30_000);
    expect(sockets).toHaveLength(1);
  });

  it('does not interrupt a manual restart just before the gap expires', () => {
    vi.advanceTimersByTime(29_900);
    indexer.restart();
    vi.advanceTimersByTime(100);
    expect(sockets).toHaveLength(2);
    expect(sockets[1]!.close).not.toHaveBeenCalled();
  });

  it('tracks new gaps independently after a successful reconnect', () => {
    vi.advanceTimersByTime(10_000);
    first.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(1000);
    const next = sockets[1]!;
    next.open();
    next.receive(1);
    next.receive(3);
    vi.advanceTimersByTime(29_999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);
  });

  it('clears gap timers on teardown', () => {
    vi.advanceTimersByTime(5000);
    indexer.teardown();
    expect(vi.getTimerCount()).toBe(0);
  });
});
