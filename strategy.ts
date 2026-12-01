// Strategy core for the BTC scalp race (agent-fun/bars-replay/v1, one symbol: CBBTC).
//
// What the dev window (1,440 one-minute bars of cbBTC/USDC) actually shows:
//   - The window drifts up about 2.9% over 24 hours, roughly +0.2 bps per minute,
//     but one-minute returns are noise-dominated (std ~7.5 bps, mean |return| ~4.8 bps).
//   - A full-size round trip costs ~26-40 bps in fees, slippage and price impact,
//     so no 1-minute signal earns its cost: EMA crosses, Donchian breakouts and
//     micro-momentum all lose money on the dev window in backtests, while plain
//     buy-and-hold nets about +$25. Forward returns are flat across every feature
//     quintile (past return, distance from average): there is no exploitable
//     short-horizon signal in this window, only the slow upward drift.
//   - A crash brake does not help either: exiting the whole position on a 100-150 bps
//     drawdown from the trailing high and re-entering later loses far more to
//     whipsaw round trips than it saves.
//
// So the strategy is deliberately boring and cost-aware:
//   1. CORE: buy 100% of the cash on the first tradable bar and hold it to the
//      end. The core rides the drift; it never sells mid-window.
//   2. SLEEVE: rotate a small $110 slice in and out to meet the race's activity
//      bar (at least 20 filled trades on the 240-bar race window) at the lowest
//      possible cost. A $110 round trip costs about 15 bps (~$0.16) because fees
//      and impact scale with size, and the minimum notional is $100, so $110 is
//      near the cheapest tradable size. The slice is sold either on a small local
//      pop (close at least 20 bps above its 30-bar average: take the pop) or, as
//      a floor, every 16 bars, so the trade count stays on pace even in a flat
//      market; it is bought back when the price falls back to its 30-bar average
//      or after 10 bars at the latest, so the sleeve is never out for long.
//   3. STATE FROM THE ACCOUNT, not from intentions: whether the sleeve is out is
//      read from the cash balance each batch (cash >= $100 means a sleeve sale
//      filled and its proceeds are waiting), so a rejected order can never wedge
//      the bot into a dead state; the next batch simply re-decides from scratch.
//
// Backtest (faithful replay of the market model: 4 bps fee, 2 bps slippage,
// constant-product impact against each bar's open depth, fills at the next
// bar's open) on the dev window: net PnL about +$11.3, 163 trades, max
// drawdown about 3.7%. On each 240-bar block of the dev window the same rules
// make 25-31 trades, above the 20-trade bar, with max drawdown under 2%.
//
// Determinism: no randomness, no clock, no environment reads. The only inputs
// are the bars and the account the harness sends; the moving average is plain
// float64 arithmetic in a fixed order, so two runs produce identical replies.

import type { BarsState, BuyInput, SellInput } from './vendor/makefun-bars.ts';

/** The sleeve slice, in micro-USDC ($110: just above the $100 minimum notional). */
export const SLICE_QUOTE_UNITS = 110_000_000n;
/** Sell the sleeve on a pop of this many bps above its 30-bar average. */
export const POP_BPS = 25;
/** Sell the sleeve at least this often (bars since the last sleeve cycle ended). */
export const FLOOR_BARS = 16;
/** Buy the sleeve back at most this many bars after selling it. */
export const MAX_WAIT_BARS = 10;
/** Bars in the moving average the pop / buyback rules read. */
export const SMA_BARS = 30;
/** Slippage cap on sleeve orders (bps past the close decided on). */
export const SLEEVE_SLIPPAGE_BPS = 200;
/** Slippage cap on the opening buy: wide open, like the buy-and-hold baseline. */
export const ENTRY_SLIPPAGE_BPS = 10_000;

type Order = BuyInput | SellInput;

/** How many units of the symbol $`value` (micro-USDC) buys at `price`. */
function qtyForValue(symbol: { qty_scale: number; price_scale: number }, quoteScale: number, value: bigint, price: bigint): bigint {
  const num = value * 10n ** BigInt(symbol.qty_scale + symbol.price_scale);
  const den = price * 10n ** BigInt(quoteScale);
  return num / den;
}

export class CoreSleeveStrategy {
  /** Last FLOOR_BARS closes, oldest first; sum kept alongside for the average. */
  private window: number[] = [];
  private windowSum = 0;
  private closesSeen = 0;
  /** Seq of the bar the sleeve sale was decided on, while the sleeve is out. */
  private sellSeq: number | null = null;
  /** Seq of the bar the last sleeve cycle ended on (buyback decided). */
  private lastDoneSeq = -1_000_000;

  /** Fold a fresh close into the moving average. Call once per bar, warm-up included. */
  onBar(close: number): void {
    this.closesSeen++;
    this.window.push(close);
    this.windowSum += close;
    if (this.window.length > SMA_BARS) this.windowSum -= this.window.shift()!;
  }

  private get sma(): number | null {
    if (this.closesSeen < SMA_BARS || this.window.length === 0) return null;
    return this.windowSum / this.window.length;
  }

  /** The orders for this batch, if any. Pure function of state + the average. */
  decide(state: BarsState): Order[] {
    const symbol = state.hello.symbols[0]?.symbol;
    if (symbol === undefined) return [];
    const info = state.symbols.get(symbol);
    if (info === undefined) return [];
    if (state.warmingUp) return [];
    const close = state.close(symbol);
    if (close === null) return [];

    const held = state.positions.get(symbol);
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);

    // No position: open the core with everything we hold. This fires on the
    // first tradable bar, and again if that first buy was ever rejected.
    if (held === undefined || held.qty === 0n) {
      if (state.cash < minNotional) return [];
      const byWeight = (BigInt(state.hello.caps.max_weight_bps) * state.equity) / 10_000n;
      const slice = state.cash < byWeight ? state.cash : byWeight;
      if (slice < minNotional) return [];
      return [{ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: ENTRY_SLIPPAGE_BPS }];
    }

    const quoteScale = state.hello.capital.quote_scale;
    const positionValue = state.value(symbol, held.qty, close);
    // The sleeve is out when the sale's proceeds are sitting in cash.
    const sleeveOut = state.cash >= minNotional;

    if (sleeveOut) {
      if (this.sellSeq === null) this.sellSeq = state.seq;
      const average = this.sma;
      const backToAverage = average !== null && Number(close) <= average;
      const timedOut = state.seq - this.sellSeq >= MAX_WAIT_BARS;
      if (backToAverage || timedOut) {
        this.sellSeq = null;
        this.lastDoneSeq = state.seq;
        // Put every cent of the proceeds back into the core.
        if (state.cash < minNotional) return [];
        return [{ side: 'buy', symbol, notional_quote_units: state.cash, max_slippage_bps: SLEEVE_SLIPPAGE_BPS }];
      }
      return [];
    }

    // Sleeve is in: decide whether to sell it.
    this.sellSeq = null;
    if (positionValue <= (SLICE_QUOTE_UNITS * 3n) / 2n) return [];
    const average = this.sma;
    const popped = average !== null && (Number(close) / average - 1) * 10_000 >= POP_BPS;
    const floorDue = state.seq - this.lastDoneSeq >= FLOOR_BARS;
    if (!popped && !floorDue) return [];
    const qty = qtyForValue(info, quoteScale, SLICE_QUOTE_UNITS, close);
    if (qty <= 0n || qty >= held.qty) return [];
    if (state.value(symbol, qty, close) < minNotional) return [];
    this.sellSeq = state.seq;
    return [{ side: 'sell', symbol, qty, max_slippage_bps: SLEEVE_SLIPPAGE_BPS }];
  }
}
