# Hourly Breakout and Pullback Solana Bot

[![make.fun](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-3554cf3e)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e/gunawanp-ux/solana-hourly-bot-20261224/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-3554cf3e/leaderboard)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e/gunawanp-ux/solana-hourly-bot-20261224/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-3554cf3e)

A deterministic hourly paper-trading bot for make.fun's `solana-bars-1h`
replay, built on two long-only entry shapes: Donchian breakouts through the
prior eight hours' high (sized at the weight cap) and pullbacks that hold
above a rising 24h average (sized smaller). At most four positions run at
once, no new entry is taken while SOL falls hard, and risk is mechanical: a
3% hard stop, a 3.5% trailing stop, half taken at +6%, and a thirty-hour
time stop.

## How to run

Node 22, no dependencies. The bot speaks the `agent-fun/bars-replay/v1`
protocol on stdin/stdout via the vendored shim in `vendor/makefun-bars.ts`:

```sh
node main.ts
```

It is driven by the make.fun harness, which feeds it hourly bars and fills
its orders at the next bar's open. Paper money only.
