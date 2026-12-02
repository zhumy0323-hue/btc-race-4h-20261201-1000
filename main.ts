// BTC scalp race bot, v2: core-and-sleeve trend rider with a pace guard
// for agent-fun/bars-replay/v1.
//
// The bot trades one symbol, CBBTC (Coinbase Wrapped BTC) against USDC, one
// closed 1-minute bar at a time. It buys the core position in full on the
// first tradable bar and holds it, and rotates a small $101 sleeve in and out
// (sell on a small pop above the 30-bar average, or every 20 bars at the
// latest; buy back at the average or after 10 bars) so the entry clears the
// race's 20-trade bar at minimal cost — and a pace guard watches the filled
// trade count and forces a sleeve cycle whenever it lags the pace of 23
// trades per 240 bars. See strategy.ts for the full reasoning and the
// dev-window backtest numbers.
//
// Wire protocol: newline-delimited JSON on stdin/stdout, one reply per batch
// echoing its seq. The vendored shim (vendor/makefun-bars.ts, a byte-for-byte
// copy of the kit's SDK) owns the wire; this file only feeds it fresh bars,
// counts the fills each batch delivers, and passes the strategy's orders
// through. Nothing here reads the clock, the environment, or any file: the
// bot is a pure function of the bars, the fills and the account.

import { runBars, type BarsState, type Batch } from './vendor/makefun-bars.ts';
import { PaceGuardStrategy } from './strategy.ts';

const strategy = new PaceGuardStrategy();
// The universe holds one symbol; remember it from hello instead of looking
// it up on every batch.
let symbol: string | undefined;

await runBars({
  onHello(state: BarsState) {
    symbol = state.hello.symbols[0]?.symbol;
  },
  onBatch(state: BarsState, batch: Batch) {
    // Count this batch's filled orders first: the pace guard paces on fills
    // (rejected orders never count), and these fills resolved at this bar's
    // open, before this decision.
    strategy.noteFills(batch.fills);
    // Feed every fresh bar into the strategy's average, including warm-up
    // bars (their orders would be rejected, so only the average is built).
    // A batch with no bar for our symbol carries nothing new: stay silent.
    if (symbol !== undefined) {
      const bar = batch.bars.find((b) => b.symbol === symbol);
      if (bar === undefined) return [];
      strategy.onBar(Number(bar.c));
    }
    return strategy.decide(state);
  },
});
