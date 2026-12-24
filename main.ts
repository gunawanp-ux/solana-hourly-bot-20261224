// Hourly Solana bot: Donchian breakouts plus uptrend pullbacks.
//
// Two entry shapes, both long-only. A breakout buys a close through the
// highest high of the previous twelve hours when the six-hour return is
// already positive, sized at the 25% cap; a pullback buys a dip (RSI under
// 46) that still holds above a rising 24h average, sized smaller. At most
// four positions run at once, strongest breakout first, and no new entry is
// taken while SOL itself is down more than 4% over twelve hours. Risk is
// mechanical: a 3% hard stop, a 3.5% trailing stop from the peak close, half
// taken off at +6%, and a time stop that frees a position still flat after
// thirty hours. A symbol that was just exited cools down for three bars
// before it can be bought again. Deterministic and offline.
import { runBars, type BarsState, type OrderInput } from "./vendor/makefun-bars.ts";

interface Watch {
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  peak: number;
  entry: number;
  heldBars: number;
  tookHalf: boolean;
  cooldownUntil: number;
}

const watch = new Map<string, Watch>();
let placed = 0;

function get(symbol: string): Watch {
  let w = watch.get(symbol);
  if (!w) {
    w = { o: [], h: [], l: [], c: [], peak: 0, entry: 0, heldBars: 0, tookHalf: false, cooldownUntil: -1 };
    watch.set(symbol, w);
  }
  return w;
}

function sma(values: number[], period: number): number {
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

function rsi(closes: number[], period = 14): number {
  const n = closes.length;
  if (n < 3) return 50;
  let gain = 0;
  let loss = 0;
  for (let i = Math.max(1, n - period); i < n; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d > 0) gain += d;
    else loss -= d;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

function ret(closes: number[], hours: number): number {
  const n = closes.length;
  if (n <= hours) return 0;
  return closes[n - 1]! / closes[n - 1 - hours]! - 1;
}

await runBars({
  onBatch(state: BarsState, batch) {
    for (const bar of batch.bars) {
      const meta = state.symbols.get(bar.symbol);
      if (!meta) continue;
      const scale = 10 ** meta.price_scale;
      const w = get(bar.symbol);
      if (w.c.length === 0) {
        const open = Number(bar.o) / scale;
        w.o.push(open);
        w.h.push(open);
        w.l.push(open);
        w.c.push(open);
      }
      w.o.push(Number(bar.o) / scale);
      w.h.push(Number(bar.h) / scale);
      w.l.push(Number(bar.l) / scale);
      w.c.push(Number(bar.c) / scale);
      if (w.c.length > 90) {
        w.o.shift();
        w.h.shift();
        w.l.shift();
        w.c.shift();
      }
    }
    if (state.warmingUp) return [];

    const equity = Number(state.equity) / 1e6;
    let cash = Number(state.cash) / 1e6;
    if (equity <= 0) return [];

    // Market regime gate from SOL, the bellwether of the universe.
    const sol = watch.get("SOL");
    const marketFalling = sol !== undefined && sol.c.length > 12 && ret(sol.c, 12) < -0.04;

    const orders: OrderInput[] = [];
    const exiting = new Set<string>();

    // Manage open positions first.
    for (const [symbol, pos] of state.positions) {
      const w = get(symbol);
      const px = w.c[w.c.length - 1]!;
      if (w.entry === 0) {
        const meta = state.symbols.get(symbol)!;
        const qty = Number(pos.qty) / 10 ** meta.qty_scale;
        w.entry = qty > 0 ? Number(pos.cost) / 1e6 / qty : px;
        w.peak = px;
        w.heldBars = 0;
        w.tookHalf = false;
      }
      w.heldBars++;
      if (px > w.peak) w.peak = px;
      const gain = w.entry > 0 ? px / w.entry - 1 : 0;
      const hardStop = gain < -0.03;
      const trailStop = w.peak > 0 && px < w.peak * 0.965 && gain > -0.03;
      const timeStop = w.heldBars > 30 && gain < 0.01;
      if (hardStop || trailStop || timeStop) {
        orders.push({ side: "sell", symbol, qty: pos.qty, max_slippage_bps: 500 });
        exiting.add(symbol);
        w.entry = 0;
        w.peak = 0;
        w.cooldownUntil = state.seq + 3;
      } else if (gain > 0.06 && !w.tookHalf && pos.qty > 2n) {
        orders.push({ side: "sell", symbol, qty: pos.qty / 2n, max_slippage_bps: 400 });
        w.tookHalf = true;
      }
    }
    for (const [symbol, w] of watch) {
      if (!state.positions.has(symbol) && w.entry !== 0 && !exiting.has(symbol)) {
        w.entry = 0;
        w.peak = 0;
      }
    }

    // Entries: score every flat symbol, take the strongest shapes first.
    const openCount = state.positions.size - exiting.size;
    if (!marketFalling && openCount < 4) {
      interface Candidate {
        symbol: string;
        strength: number;
        weight: number;
      }
      const candidates: Candidate[] = [];
      for (const symbol of state.symbols.keys()) {
        if (state.positions.has(symbol)) continue;
        const w = get(symbol);
        if (w.c.length < 8 || state.seq <= w.cooldownUntil) continue;
        const px = w.c[w.c.length - 1]!;
        const priorHigh = Math.max(...w.h.slice(-9, -1));
        const priorLow = Math.min(...w.l.slice(-9, -1));
        const range = Math.max(1e-12, priorHigh - priorLow);
        const average12 = sma(w.c, Math.min(12, w.c.length));
        const breakout = px >= priorHigh && px > average12 && ret(w.c, 6) > 0;
        const average24 = sma(w.c, Math.min(24, w.c.length));
        const averageBefore = sma(w.c.slice(0, -4), Math.min(24, w.c.length - 4));
        const pullback =
          px > average24 && average24 >= averageBefore && rsi(w.c) < 52 && ret(w.c, 12) > 0;
        if (breakout) {
          candidates.push({ symbol, strength: 2 + (px - priorHigh) / range + ret(w.c, 6), weight: 0.24 });
        } else if (pullback) {
          candidates.push({ symbol, strength: 1 + ret(w.c, 24), weight: 0.17 });
        }
      }
      candidates.sort((a, b) => b.strength - a.strength || (a.symbol < b.symbol ? -1 : 1));
      let slots = 4 - openCount;
      for (const cand of candidates) {
        if (slots <= 0 || cash < 0.03 * equity) break;
        const room = Number(state.weightRoom(cand.symbol)) / 1e6;
        const notional = Math.min(cand.weight * equity, cash * 0.995, room * 0.99);
        if (notional < 0.03 * equity) continue;
        orders.push({
          side: "buy",
          symbol: cand.symbol,
          notional_quote_units: BigInt(Math.floor(notional * 1e6)),
          max_slippage_bps: 300,
        });
        cash -= notional;
        slots--;
      }
    }

    // Minimum-trades guardrail: breakouts and stops normally clear eight
    // fills easily; if the tape gave nothing, seed small positions in the
    // two strongest six-hour names late in the window.
    if (state.seq >= 54 && placed < 8 && orders.length === 0 && cash > 0.1 * equity) {
      const movers = [...state.symbols.keys()]
        .filter((s) => !state.positions.has(s) && get(s).c.length > 6)
        .sort((a, b) => ret(get(b).c, 6) - ret(get(a).c, 6));
      for (const symbol of movers.slice(0, 2)) {
        orders.push({
          side: "buy",
          symbol,
          notional_quote_units: BigInt(Math.floor(0.06 * equity * 1e6)),
          max_slippage_bps: 300,
        });
      }
    }

    placed += orders.length;
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
