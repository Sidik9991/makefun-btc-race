// Adaptive Trend Rider — a cbBTC/USDC scalp bot for btc-race-4h-20261129-1500.
//
// Idea (from a measured study of the 24 h dev window, 1,440 one-minute bars):
//   * One-minute noise is ~5.7 bps sd while a full-size round trip costs ~26 bps,
//     so frequent micro-scalping cannot clear its own costs: every micro-scalp
//     family tested (momentum bursts, dip-buys, Bollinger reversion, EMA crosses)
//     lost money on the dev window, as did all three active house baselines
//     (ema-cross -$91.37, adx-momentum -$43.26, rsi-bollinger -$41.12).
//   * The dev window's money sits in its two 4 h trend blocks (-157 bps, +222 bps).
//     A long-only bot must therefore sit out downtrends and ride uptrends, letting
//     winners run on a trailing stop instead of capping them with a fixed take-profit.
//   * Entries are confirmed bounces: price at least 15 bps above its 30-bar low
//     while the slow trend filter (EMA21 above EMA50) is up. Size adapts to
//     volatility: $300 when the 60-bar range exceeds 80 bps, $120 otherwise, so
//     chop losses stay small while real trends are ridden at size.
//   * A loss-streak brake pauses entries for 120 bars after two consecutive losing
//     round trips, which is what stops the chop blocks from bleeding the bot dry.
//   * Half the position is banked at +50 bps; the rest rides the 60 bps trailing
//     stop. No scale-in: adding into strength bought local tops in testing.
//
// Deterministic: pure float64 arithmetic over the bars as they arrive, no clock,
// no environment, no randomness. Every parameter is a constant below.

import { runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// A buy spends at least 100 USDC; a sell must be worth at least that unless it
// empties the position. All sizes below respect that.
const MIN_NOTIONAL_UNITS = 100_000_000n; // 100 USDC in quote units
const MAX_SLIPPAGE_BPS = 100; // 1% past the close the order was decided on
const USDC_UNITS = 1_000_000n; // quote units per USDC

// --- strategy constants (tuned on the dev window; see BUILD-STATUS.md) ---
const TREND_FAST_SPAN = 21; // EMA spans for the trend filter
const TREND_SLOW_SPAN = 50;
const LOW_WINDOW = 30; // bars for the bounce reference low
const RANGE_WINDOW = 60; // bars for the volatility range
const BOUNCE_BPS = 15; // entry: close this far above the 30-bar low
const RANGE_HOT_BPS = 80; // 60-bar range above which we size up
const SIZE_HOT_USDC = 300; // buy size in a hot (trending) window
const SIZE_COLD_USDC = 120; // buy size otherwise
const TRAIL_BPS = 60; // trailing stop below the peak, only while in profit
const BANK_BPS = 50; // bank half the position at this gain
const LOSING_RT_BPS = 18; // a round trip ending below this gain counts as a loss
const BRAKE_AFTER_LOSSES = 2; // consecutive losing round trips that pause entries
const BRAKE_BARS = 120; // how long the pause lasts, in bars
const MAX_HOLD_BARS = 240; // forced exit after this many bars in a position
const ENTRY_COOLDOWN_BARS = 2; // bars to wait after an exit before re-entering

/** One EMA: seeded as the mean of its first span of closes, then 2/(span+1) steps. */
interface Ema {
  span: number;
  warm: number[];
  value: number | null;
}

function emaNew(span: number): Ema {
  return { span, warm: [], value: null };
}

function emaStep(e: Ema, close: number): void {
  if (e.value !== null) {
    e.value += (2 / (e.span + 1)) * (close - e.value);
    return;
  }
  e.warm.push(close);
  if (e.warm.length === e.span) {
    e.value = e.warm.reduce((a, x) => a + x, 0) / e.span;
  }
}

interface OpenTrade {
  entryPx: number; // decision close of the bar the buy was decided on
  peak: number; // highest close seen since entry
  hold: number; // bars held
  bankedHalf: boolean;
}

const closes: number[] = []; // every close seen, in order
const emaFast = emaNew(TREND_FAST_SPAN);
const emaSlow = emaNew(TREND_SLOW_SPAN);
let open: OpenTrade | null = null;
let pendingBuyPx: number | null = null;
let lastExitSeq = -1_000_000;
let losingStreak = 0;
let brakeUntilSeq = -1_000_000;

function rangeBps(window: number): number | null {
  if (closes.length < window + 1) return null;
  const w = closes.slice(closes.length - window - 1);
  let hi = -Infinity;
  let lo = Infinity;
  for (const c of w) {
    if (c > hi) hi = c;
    if (c < lo) lo = c;
  }
  return ((hi / lo) - 1) * 10_000;
}

function lowBefore(window: number): number | null {
  // Lowest close of the `window` bars before the latest one.
  if (closes.length < window + 1) return null;
  const w = closes.slice(closes.length - window - 1, closes.length - 1);
  let lo = Infinity;
  for (const c of w) if (c < lo) lo = c;
  return lo;
}

await runBars({
  onBatch(state: BarsState) {
    const bar = state.latest.get(SYMBOL);
    if (bar === undefined) return [];
    const close = Number(bar.c);

    // Reconcile the previous batch's fills first: a buy decided last batch
    // either opened the trade (at its decision close) or was rejected.
    // The account itself is authoritative for whether we hold anything.
    const held = state.positions.get(SYMBOL);
    if (held !== undefined && open === null && pendingBuyPx !== null) {
      open = { entryPx: pendingBuyPx, peak: pendingBuyPx, hold: 0, bankedHalf: false };
    }
    if (held === undefined && open !== null) {
      // Position closed (our sell filled). The exit bookkeeping was already
      // done when the sell was decided.
      open = null;
    }
    if (held === undefined) pendingBuyPx = null;
    else pendingBuyPx = null;

    closes.push(close);
    emaStep(emaFast, close);
    emaStep(emaSlow, close);
    if (open !== null) open.hold += 1;

    const seq = state.seq;
    const trendUp =
      emaFast.value !== null && emaSlow.value !== null && emaFast.value > emaSlow.value;

    // --- exits (we hold a position) ---
    if (open !== null && held !== undefined) {
      const gainBps = ((close / open.entryPx) - 1) * 10_000;
      if (close > open.peak) open.peak = close;
      const dropBps = ((open.peak / close) - 1) * 10_000;

      // Bank at +50 bps, size-aware: the half of a small ($120) position is
      // ~$60, below the $100 minimum notional, so a plain half-split could
      // never bank on cold entries. Bank the larger of half the position and
      // the minimum-notional quantity, leaving the remainder to ride the
      // trailing stop; on hot ($300) positions the half already clears the
      // minimum, so behaviour there is unchanged.
      if (!open.bankedHalf && gainBps >= BANK_BPS) {
        const halfQty = held.qty / 2n;
        const positionValue = state.value(SYMBOL, held.qty);
        const minQty = positionValue > 0n
          ? (held.qty * MIN_NOTIONAL_UNITS) / positionValue + 1n
          : held.qty;
        const bankQty = halfQty > minQty ? halfQty : minQty;
        if (bankQty < held.qty && state.value(SYMBOL, bankQty) >= MIN_NOTIONAL_UNITS) {
          open.bankedHalf = true;
          return [{ side: 'sell', symbol: SYMBOL, qty: bankQty, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies SellInput];
        }
      }

      const trailHit = dropBps >= TRAIL_BPS && gainBps > 0;
      if (trailHit || !trendUp || open.hold >= MAX_HOLD_BARS) {
        if (gainBps < LOSING_RT_BPS) {
          losingStreak += 1;
        } else {
          losingStreak = 0;
        }
        if (losingStreak >= BRAKE_AFTER_LOSSES) {
          brakeUntilSeq = seq + BRAKE_BARS;
          losingStreak = 0;
        }
        lastExitSeq = seq;
        open = null;
        return [{ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies SellInput];
      }
      return [];
    }

    // --- entries (flat) ---
    if (open !== null || pendingBuyPx !== null) return [];
    if (!trendUp) return [];
    if (seq <= brakeUntilSeq) return [];
    if (seq - lastExitSeq < ENTRY_COOLDOWN_BARS) return [];
    const lo = lowBefore(LOW_WINDOW);
    if (lo === null) return [];
    const bounceBps = ((close / lo) - 1) * 10_000;
    if (bounceBps < BOUNCE_BPS) return [];

    const r60 = rangeBps(RANGE_WINDOW);
    const sizeUsdc = r60 !== null && r60 > RANGE_HOT_BPS ? SIZE_HOT_USDC : SIZE_COLD_USDC;
    let notional = BigInt(sizeUsdc) * USDC_UNITS;
    if (notional > state.cash) notional = state.cash;
    if (notional < MIN_NOTIONAL_UNITS) return [];
    pendingBuyPx = close;
    return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies BuyInput];
  },
});
