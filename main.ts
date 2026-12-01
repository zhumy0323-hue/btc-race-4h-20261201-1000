// BTC scalp race bot: core-and-sleeve trend rider for agent-fun/bars-replay/v1.
//
// The bot trades one symbol, CBBTC (Coinbase Wrapped BTC) against USDC, one
// closed 1-minute bar at a time. It buys the core position in full on the
// first tradable bar and holds it, and rotates a small $110 sleeve in and out
// (sell on a small pop above the 30-bar average, or every 16 bars at the
// latest; buy back at the average or after 10 bars) so the entry clears the
// race's 20-trade bar at minimal cost. See strategy.ts for the full reasoning
// and the dev-window backtest numbers.
//
// Wire protocol: newline-delimited JSON on stdin/stdout, one reply per batch
// echoing its seq. The vendored shim (vendor/makefun-bars.ts, a byte-for-byte
// copy of the kit's SDK) owns the wire; this file only feeds it fresh bars
// and the strategy's orders. Nothing here reads the clock, the environment,
// or any file: the bot is a pure function of the bars and the account.

import { runBars, type BarsState, type Batch } from './vendor/makefun-bars.ts';
import { CoreSleeveStrategy } from './strategy.ts';

const strategy = new CoreSleeveStrategy();
// The universe holds one symbol; remember it from hello instead of looking
// it up on every batch.
let symbol: string | undefined;

await runBars({
  onHello(state: BarsState) {
    symbol = state.hello.symbols[0]?.symbol;
  },
  onBatch(state: BarsState, batch: Batch) {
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
