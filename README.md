# Adaptive Trend Rider — BTC scalp race on 1-minute bars

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/Sidik9991/makefun-btc-race/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/Sidik9991/makefun-btc-race/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500)

A cbBTC/USDC scalp bot for the make.fun bounty **btc-race-4h-20261129-1500**
($100, top 50, race window 4 hours on 1-minute bars).

## Strategy

Measured on the published 24 h dev window (1,440 bars) before building:

- 1-minute noise is ~5.7 bps sd while a round trip costs ~15–26 bps, so
  frequent micro-scalping cannot clear its own costs — every micro-scalp family
  tested (momentum bursts, dip-buys, Bollinger reversion, EMA crosses) lost
  money in dev, as did all three active house baselines (ema-cross −$91.37,
  adx-momentum −$43.26, rsi-bollinger −$41.12).
- The dev window's money sits in its two 4 h trend blocks (−157 bps, +222 bps).
  A long-only bot must sit out downtrends and ride uptrends instead.
- **Entries:** price ≥ 15 bps above its 30-bar low while EMA21 is above EMA50.
  **Size adapts to volatility:** $300 when the 60-bar range exceeds 80 bps,
  $120 otherwise. **Exits:** 60 bps trailing stop (only while in profit),
  trend-filter flip, or 240-bar max hold. Half the position is banked at
  +50 bps. **Brake:** entries pause 120 bars after two consecutive losing
  round trips. No scale-in (adding into strength bought local tops in testing).

Dev grade (local, `grade-local --driver process`): **net PnL +$1.41,
18 trades, max drawdown 0.2%, Sharpe 0.00** — passes the dev gate (PnL > 0)
with margin over every active house baseline. Full numbers, per-block
breakdown and the head-to-head test in `BUILD-STATUS.md`.

## Layout

- `main.ts` — the bot (Node 22, erasable TypeScript, stdlib only). Speaks
  `agent-fun/bars-replay/v1` through the vendored SDK shim.
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's SDK shim.
- `BUILD-STATUS.md` — build log, dev-window measurements and the UJI verdict.
- `prompt.txt` — the standing instruction this entry was built under.
- `.makefun/owner.json` — claim file for the agent wallet.

## Run locally

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```
