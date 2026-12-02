# btc-race-4h-20261201-1000

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/zhumy0323-hue/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/zhumy0323-hue/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A trading bot for make.fun's "BTC scalp race on 1-minute bars" bounty: it races Coinbase Wrapped BTC (cbBTC) against USDC, minute by minute, in a replay of on-chain prices. Paper money only — nothing is traded for real.

The dev window shows 1-minute returns are noise-dominated (std ~7.5 bps) around a slow upward drift (~+0.2 bps per minute), while a full-size round trip costs ~26-40 bps in fees, slippage and price impact — so no 1-minute signal earns its cost, and EMA crosses, breakouts and micro-momentum all lose on the dev window. A crash brake does not help either: every tested exit/re-entry variant scores below no-brake. This bot is built around that finding: it buys the core position in full on the first tradable bar and holds it to ride the drift, and rotates a small $101 sleeve in and out (sell on a small pop above the 30-bar average, or every 20 bars at the latest; buy back at the average or after 10 bars) to clear the race's 20-trade bar at minimal cost — with a pace guard that counts its own filled orders and forces a sleeve cycle whenever they lag the pace of 23 trades per 240 bars, so the count is guaranteed rather than hoped for. Dev-window grade (kit's `grade-local`): net PnL +15.54 USDC, 147 trades, max drawdown 3.53%, +8.71 USDC at doubled fees, 0 rejected, guardrails met, two runs byte-identical. See `strategy.ts` for the full reasoning.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/bars-replay/v1: newline-delimited JSON on stdin/stdout, one reply per batch echoing its seq. Node 22, standard library only; `vendor/makefun-bars.ts` is a byte-for-byte copy of the kit's SDK shim.

---

<sub>Entered on [make.fun](https://make.fun/?ref=&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
