import { describe, expect, it } from 'vitest';

import { isParentSubaccountTradeHistoryResponse } from '../indexerChecks';

describe('isParentSubaccountTradeHistoryResponse', () => {
  it('accepts LIQUIDATION_CLOSE records with null orderId and orderType', () => {
    const response = {
      pageSize: 100,
      totalResults: 1,
      offset: 0,
      tradeHistory: [
        {
          id: '80b6a27c-8803-5cd9-9658-2bcaffd9fff5',
          marketId: 'BTC-USD',
          orderId: null,
          side: 'SELL',
          positionSide: 'LONG',
          entryPrice: '50000',
          executionPrice: '49000',
          value: '4900',
          prevSize: '0.1',
          additionalSize: '-0.1',
          netFee: '0',
          time: '2026-01-01T00:00:00.000Z',
          action: 'LIQUIDATION_CLOSE',
          marginMode: 'CROSS',
          orderType: null,
          netRealizedPnl: '-100',
          netRealizedPnlPercent: '-2',
          subaccountNumber: 0,
        },
      ],
    };

    expect(isParentSubaccountTradeHistoryResponse(response)).toEqual(response);
  });

  it('accepts trade history records with string orderId and orderType', () => {
    const response = {
      pageSize: 100,
      totalResults: 1,
      offset: 0,
      tradeHistory: [
        {
          id: '11111111-1111-1111-1111-111111111111',
          marketId: 'ETH-USD',
          orderId: 'order-123',
          side: 'BUY',
          positionSide: 'LONG',
          entryPrice: '3000',
          executionPrice: '3000',
          value: '3000',
          prevSize: '0',
          additionalSize: '1',
          netFee: '1.5',
          time: '2026-01-01T00:00:00.000Z',
          action: 'OPEN',
          marginMode: 'CROSS',
          orderType: 'LIMIT',
          netRealizedPnl: null,
          netRealizedPnlPercent: null,
          subaccountNumber: 0,
        },
      ],
    };

    expect(isParentSubaccountTradeHistoryResponse(response)).toEqual(response);
  });
});
