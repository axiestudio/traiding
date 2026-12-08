/**
 * Dev-only Tauri IPC mock.
 *
 * `main.tsx` installs this automatically when Vite serves the UI outside the
 * desktop shell (no `window.__TAURI_INTERNALS__`). It is loaded through a
 * dynamic import guarded by `import.meta.env.DEV`, so it never ships in a
 * production bundle and never runs inside Tauri.
 *
 * URL flags:
 *   ?mock=connect  start disconnected and show the connect dialog
 *   ?mock=live     connected with live-trading styling
 */

type MockArgs = {
  [key: string]: unknown
  onEvent?: unknown
  req?: unknown
}

type MockHandler = (args: MockArgs) => unknown

interface MockBar {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

interface MockEvent {
  event: string
  id: number
  payload: unknown
}

const w = window as unknown as Record<string, unknown>

export function installMockTauri(): void {
  if (w.__TAURI_INTERNALS__) return

  const params = new URLSearchParams(window.location.search)
  const screen = params.get('mock') || 'connected'
  let agentConfigured = screen !== 'agent-unconfigured'

  const session = {
    connected: screen !== 'connect',
    key_id: screen === 'live' ? 'AKTE…3456' : 'PKTE…3456',
    base_url:
      screen === 'live'
        ? 'https://api.alpaca.markets'
        : 'https://paper-api.alpaca.markets',
    paper: screen !== 'live',
  }

  const positions = [
    {
      symbol: 'AAPL',
      qty: '120',
      avg_entry_price: '182.40',
      current_price: '231.18',
      market_value: '27741.60',
      unrealized_pl: '5853.60',
      unrealized_plpc: '0.2674',
      unrealized_intraday_pl: '640.80',
      unrealized_intraday_plpc: '0.0237',
    },
    {
      symbol: 'NVDA',
      qty: '40',
      avg_entry_price: '121.85',
      current_price: '178.42',
      market_value: '7136.80',
      unrealized_pl: '2262.80',
      unrealized_plpc: '0.4643',
      unrealized_intraday_pl: '186.40',
      unrealized_intraday_plpc: '0.0268',
    },
    {
      symbol: 'TSLA',
      qty: '25',
      avg_entry_price: '248.10',
      current_price: '234.66',
      market_value: '5866.50',
      unrealized_pl: '-336.00',
      unrealized_plpc: '-0.0542',
      unrealized_intraday_pl: '-122.50',
      unrealized_intraday_plpc: '-0.0205',
    },
  ]

  const orders = [
    {
      id: '8f1d6c1e-2b7a-4a2e-9d6a-1a2b3c4d5e6f',
      symbol: 'MSFT',
      side: 'buy',
      order_type: 'limit',
      qty: '10',
      filled_qty: '0',
      filled_avg_price: null,
      status: 'new',
      time_in_force: 'day',
      submitted_at: '2026-11-19T14:31:00Z',
      created_at: '2026-11-19T14:31:00Z',
    },
    {
      id: '2c4e6a8b-1d3f-4b5a-8c7d-9e0f1a2b3c4d',
      symbol: 'AAPL',
      side: 'sell',
      order_type: 'stop',
      qty: '20',
      filled_qty: '0',
      filled_avg_price: null,
      status: 'accepted',
      time_in_force: 'gtc',
      submitted_at: '2026-11-19T13:58:00Z',
      created_at: '2026-11-19T13:58:00Z',
    },
    {
      id: '6a2b4c8d-3e5f-4a7b-9c1d-2e3f4a5b6c7d',
      symbol: 'AMD',
      side: 'buy',
      order_type: 'market',
      qty: '15',
      filled_qty: '15',
      filled_avg_price: '146.22',
      status: 'filled',
      time_in_force: 'day',
      submitted_at: '2026-11-18T20:04:00Z',
      created_at: '2026-11-18T20:04:00Z',
    },
    {
      id: '4d8e2f1a-6b3c-4d5e-8f7a-9b0c1d2e3f4a',
      symbol: 'TSLA',
      side: 'sell',
      order_type: 'limit',
      qty: '5',
      filled_qty: '0',
      filled_avg_price: null,
      status: 'canceled',
      time_in_force: 'day',
      submitted_at: '2026-11-18T16:12:00Z',
      created_at: '2026-11-18T16:12:00Z',
    },
  ]

  const overview = {
    connected: session.connected,
    key_id: session.key_id,
    paper: session.paper,
    base_url: session.base_url,
    account: {
      ok: true,
      data: {
        status: 'ACTIVE',
        currency: 'USD',
        equity: '128450.75',
        buying_power: '86420.10',
        cash: '58200.00',
        portfolio_value: '128450.75',
      },
    },
    clock: {
      ok: true,
      data: {
        is_open: true,
        next_open: '2026-11-20T14:30:00Z',
        next_close: '2026-11-19T21:00:00Z',
      },
    },
    positions: { ok: true, data: positions },
    orders: { ok: true, data: orders },
  }

  // Six months of deterministic daily candles ending at the quoted price.
  const day = 86_400
  const end = Math.floor(Date.now() / 1000 / day) * day
  let close = 181.2
  const bars: MockBar[] = []
  for (let index = 179; index >= 0; index -= 1) {
    const drift = Math.sin(index / 9) * 2.1 + Math.cos(index / 23) * 1.4 + 0.31
    const open = close
    close = Math.max(24, open + drift)
    const high = Math.max(open, close) + 0.6 + (index % 5) * 0.22
    const low = Math.min(open, close) - 0.5 - (index % 3) * 0.19
    bars.push({
      time: end - index * day,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 42_000_000 + ((index * 7919) % 31_000_000),
    })
  }

  // Anchor the series to the position price so the screen is coherent.
  const scale = 231.18 / bars[bars.length - 1].close
  for (const bar of bars) {
    bar.open = Number((bar.open * scale).toFixed(2))
    bar.high = Number((bar.high * scale).toFixed(2))
    bar.low = Number((bar.low * scale).toFixed(2))
    bar.close = Number((bar.close * scale).toFixed(2))
  }

  const last = bars[bars.length - 1]
  const prior = bars[bars.length - 2]
  const change = last.close - prior.close
  const pct = (change / prior.close) * 100

  /** Mask a key the same way the Rust side does. */
  const mask = (key: string): string =>
    key.length > 8 ? `${key.slice(0, 4)}…${key.slice(-4)}` : 'PK…0000'

  /**
   * A canned backtest in the shape `src/backtest.rs` returns, for both modes. A
   * manual run prices the submitted decisions at their bar's close so the pane's
   * rewind and score behave the same as with the real engine.
   */
  function mockBacktest(req: {
    symbol?: string
    mode?: string
    days?: number
    fast?: number
    slow?: number
    initialCash?: number
    strategy?: string
    executions?: {
      time: number
      side: 'buy' | 'sell'
      intent?: 'open' | 'close'
      qty?: number | null
      notional?: number | null
      percent?: number | null
    }[]
  }) {
    const strategyLabels: Record<string, string> = {
      sma: 'SMA crossover',
      macd: 'MACD',
      rsi: 'RSI reversion',
      bollinger: 'Bollinger',
      donchian: 'Donchian breakout',
    }
    const initial = req.initialCash ?? 10_000
    const manual = req.mode === 'manual'
    const executions = req.executions ?? []
    let cash = initial
    let qty = 0
    // The open lot: entry basis in cash terms, so a short's cost is its proceeds.
    type Lot = { time: number; price: number; qty: number; cost: number }
    let lot: Lot | null = null
    /** Read through a call so control-flow narrowing keeps the lot's real type. */
    const readLot = (): Lot | null => lot

    const decisions: Record<string, unknown>[] = []
    const closedTrades: Record<string, unknown>[] = []
    const rejections: { time: number; side: string; reason: string }[] = []
    const byTime = new Map<number, typeof executions>()
    for (const exec of executions) {
      const list = byTime.get(exec.time) ?? []
      list.push(exec)
      byTime.set(exec.time, list)
    }
    const floor4 = (value: number) => Math.floor(value * 10_000) / 10_000

    const points = bars.map((bar, index) => {
      if (manual) {
        for (const exec of byTime.get(bar.time) ?? []) {
          const intent = exec.intent ?? 'open'
          const side = exec.side
          const held = Math.abs(qty)
          const equity = cash + qty * bar.close
          const blocked =
            intent === 'open' && side === 'buy' && qty < 0
              ? 'Short held'
              : intent === 'open' && side === 'sell' && qty > 0
                ? 'Long held'
                : intent === 'close' && side === 'sell' && qty <= 0
                  ? 'Nothing long'
                  : intent === 'close' && side === 'buy' && qty >= 0
                    ? 'Nothing short'
                    : null
          if (blocked) {
            rejections.push({ time: bar.time, side, reason: blocked })
            continue
          }

          let want: number
          if (exec.qty) want = exec.qty
          else if (exec.notional) want = exec.notional / bar.close
          else if (exec.percent)
            want =
              intent === 'open'
                ? (equity * exec.percent) / 100 / bar.close
                : (held * exec.percent) / 100
          else want = intent === 'close' ? held : cash / bar.close
          const size = floor4(intent === 'close' ? Math.min(want, held) : want)
          if (size <= 0) {
            rejections.push({ time: bar.time, side, reason: 'Too small' })
            continue
          }
          const notional = size * bar.close
          if (intent === 'open' && notional > cash + 1e-9) {
            rejections.push({ time: bar.time, side, reason: 'Above cash' })
            continue
          }

          if (intent === 'open') {
            cash += side === 'buy' ? -notional : notional
            qty += side === 'buy' ? size : -size
            lot =
              lot && Math.sign(lot.qty) === Math.sign(qty)
                ? {
                    time: lot.time,
                    price: (lot.price * Math.abs(lot.qty) + notional) / Math.abs(qty),
                    qty,
                    cost: lot.cost + notional,
                  }
                : { time: bar.time, price: bar.close, qty, cost: notional }
            decisions.push({
              time: bar.time,
              side,
              intent,
              qty: size,
              price: bar.close,
              fee: 0,
              cashAfter: Number(cash.toFixed(2)),
              qtyAfter: Number(qty.toFixed(4)),
              equityAfter: Number((cash + qty * bar.close).toFixed(2)),
              pnl: null,
            })
            continue
          }

          const share = size / held
          const entry = readLot() ?? { time: bar.time, price: bar.close, qty: 0, cost: 0 }
          const cost = entry.cost * share
          const pnl = side === 'sell' ? notional - cost : cost - notional
          cash += side === 'sell' ? notional : -notional
          qty += side === 'sell' ? -size : size
          closedTrades.push({
            entryTime: entry.time,
            exitTime: bar.time,
            entryPrice: entry.price,
            exitPrice: bar.close,
            qty: size,
            pnl: Number(pnl.toFixed(2)),
            returnPct: cost > 0 ? Number(((pnl / cost) * 100).toFixed(2)) : 0,
            holdingDays: Math.round((bar.time - entry.time) / 86_400),
          })
          lot = qty === 0 ? null : { ...entry, qty, cost: entry.cost - cost }
          decisions.push({
            time: bar.time,
            side,
            intent,
            qty: size,
            price: bar.close,
            fee: 0,
            cashAfter: Number(cash.toFixed(2)),
            qtyAfter: Number(qty.toFixed(4)),
            equityAfter: Number((cash + qty * bar.close).toFixed(2)),
            pnl: Number(pnl.toFixed(2)),
          })
        }
      }
      const equity = manual
        ? cash + qty * bar.close
        : initial * (1 + (index / Math.max(1, bars.length - 1)) * 0.18 + Math.sin(index / 11) * 0.03)
      return {
        time: bar.time,
        equity: Number(equity.toFixed(2)),
        benchmark: Number((initial * (bar.close / bars[0].close)).toFixed(2)),
      }
    })

    const final = points[points.length - 1]
    const totalReturn = (final.equity / initial - 1) * 100
    const benchmark = (final.benchmark / initial - 1) * 100
    const trades = manual
      ? closedTrades.length
      : 5
    const wins = manual
      ? closedTrades.filter((trade) => Number(trade.pnl) > 0).length
      : 4
    const autoTrades = manual
      ? closedTrades
      : bars.slice(-8, -3).map((bar, index) => ({
          entryTime: bar.time - 3 * 86_400,
          exitTime: bar.time,
          entryPrice: Number((bar.close - 4).toFixed(2)),
          exitPrice: bar.close,
          qty: 12.5,
          pnl: index % 3 === 2 ? -42.5 : 118.4 + index * 21,
          returnPct: 2.4,
          holdingDays: 3,
        }))

    // Underwater and monthly returns, mirroring the Rust result shapes.
    let peak = initial
    const drawdownCurve = points.map((point) => {
      peak = Math.max(peak, point.equity)
      return {
        time: point.time,
        pct: Number((((point.equity - peak) / peak) * 100).toFixed(2)),
      }
    })
    const monthBuckets = new Map<string, { year: number; month: number; equity: number }>()
    for (const point of points) {
      const date = new Date(point.time * 1000)
      const key = `${date.getUTCFullYear()}-${date.getUTCMonth()}`
      monthBuckets.set(key, {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        equity: point.equity,
      })
    }
    let monthBase = initial
    const monthlyReturns = [...monthBuckets.values()].map((bucket) => {
      const changePct = (bucket.equity / monthBase - 1) * 100
      monthBase = bucket.equity
      return { year: bucket.year, month: bucket.month, pct: Number(changePct.toFixed(2)) }
    })

    return {
      mode: manual ? 'manual' : 'auto',
      symbol: req.symbol ?? 'AAPL',
      strategy: manual ? 'Manual replay' : (strategyLabels[req.strategy ?? 'sma'] ?? 'SMA crossover'),
      start: new Date(bars[0].time * 1000).toISOString().slice(0, 10),
      end: new Date(final.time * 1000).toISOString().slice(0, 10),
      days: req.days ?? 365,
      initialCash: initial,
      finalEquity: final.equity,
      metrics: {
        totalReturnPct: Number(totalReturn.toFixed(2)),
        benchmarkReturnPct: Number(benchmark.toFixed(2)),
        alphaPct: Number((totalReturn - benchmark).toFixed(2)),
        cagrPct: Number((totalReturn * 1.1).toFixed(2)),
        maxDrawdownPct: Number(Math.min(0, ...drawdownCurve.map((d) => d.pct)).toFixed(2)),
        drawdownDays: 41,
        sharpe: 1.21,
        sortino: 1.84,
        calmar: 1.49,
        winRatePct: trades > 0 ? Number(((wins / trades) * 100).toFixed(1)) : 0,
        profitFactor: trades > wins ? 2.31 : 0,
        avgWinPct: 3.1,
        avgLossPct: -1.4,
        expectancyPct: 1.42,
        exposurePct: manual ? 54.2 : 71.5,
        longestWinStreak: 3,
        longestLossStreak: 2,
        trades,
        wins,
        losses: trades - wins,
        avgHoldDays: 8.4,
        bestTradePct: 9.6,
        worstTradePct: -3.2,
      },
      equityCurve: points,
      closedTrades: autoTrades,
      openPosition:
        manual && readLot() && Math.abs(qty) > 1e-9
          ? {
              entryTime: readLot()!.time,
              entryPrice: readLot()!.price,
              qty: Number(qty.toFixed(4)),
              currentPrice: last.close,
              unrealizedPnl:
                qty > 0
                  ? qty * last.close - readLot()!.cost
                  : readLot()!.cost + qty * last.close,
            }
          : null,
      decisions,
      rejections,
      manualVsBenchmarkPct: Number((totalReturn - benchmark).toFixed(2)),
      drawdownCurve,
      monthlyReturns,
    }
  }

  // Dev-only fixtures for the panes that read the local database.
  const mockRuns = [
    {
      id: 3,
      createdAt: new Date(Date.now() - 86_400_000).toISOString(),
      symbol: 'AAPL',
      strategy: 'SMA crossover',
      mode: 'auto' as const,
      days: 365,
      totalReturnPct: 16.39,
      maxDrawdownPct: -12.4,
      trades: 5,
    },
    {
      id: 2,
      createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      symbol: 'NVDA',
      strategy: 'Manual replay',
      mode: 'manual' as const,
      days: 730,
      totalReturnPct: -4.12,
      maxDrawdownPct: -18.2,
      trades: 3,
    },
  ]

  /** A Metrics object with every field present, so panes never see undefined. */
  function mockMetrics(overrides: Record<string, number> = {}) {
    return {
      totalReturnPct: 0,
      benchmarkReturnPct: 0,
      alphaPct: 0,
      cagrPct: 0,
      maxDrawdownPct: 0,
      drawdownDays: 0,
      sharpe: 0,
      sortino: 0,
      calmar: 0,
      winRatePct: 0,
      profitFactor: 0,
      avgWinPct: 0,
      avgLossPct: 0,
      expectancyPct: 0,
      exposurePct: 0,
      longestWinStreak: 0,
      longestLossStreak: 0,
      trades: 0,
      wins: 0,
      losses: 0,
      avgHoldDays: 0,
      bestTradePct: 0,
      worstTradePct: 0,
      ...overrides,
    }
  }

  const MOCK_SCREEN = {
    symbol: 'AAPL',
    days: 730,
    start: '2025-01-02',
    end: '2026-12-08',
    splitDate: '2026-04-14',
    splitPct: 70,
    fees: 5,
    slippage: 5,
    rows: [
      {
        strategy: 'macd',
        label: 'MACD',
        metrics: mockMetrics({ totalReturnPct: 21.4, sharpe: 1.12, trades: 11 }),
        inSample: mockMetrics({ totalReturnPct: 15.2, sharpe: 1.31, trades: 8 }),
        outSample: mockMetrics({ totalReturnPct: 5.4, sharpe: 0.94, trades: 3 }),
        tradesIn: 8,
        tradesOut: 3,
      },
      {
        strategy: 'sma',
        label: 'SMA crossover',
        metrics: mockMetrics({ totalReturnPct: 18.2, sharpe: 0.97, trades: 9 }),
        inSample: mockMetrics({ totalReturnPct: 13.9, sharpe: 1.18, trades: 6 }),
        outSample: mockMetrics({ totalReturnPct: 3.8, sharpe: 0.62, trades: 3 }),
        tradesIn: 6,
        tradesOut: 3,
      },
      {
        strategy: 'bollinger',
        label: 'Bollinger',
        metrics: mockMetrics({ totalReturnPct: 9.1, sharpe: 0.51, trades: 14 }),
        inSample: mockMetrics({ totalReturnPct: 11.6, sharpe: 0.88, trades: 9 }),
        outSample: mockMetrics({ totalReturnPct: -2.2, sharpe: -0.18, trades: 5 }),
        tradesIn: 9,
        tradesOut: 5,
      },
      {
        strategy: 'rsi',
        label: 'RSI reversion',
        metrics: mockMetrics({ totalReturnPct: 6.4, sharpe: 0.34, trades: 17 }),
        inSample: mockMetrics({ totalReturnPct: 8.9, sharpe: 0.61, trades: 12 }),
        outSample: mockMetrics({ totalReturnPct: -2.3, sharpe: -0.27, trades: 5 }),
        tradesIn: 12,
        tradesOut: 5,
      },
      {
        strategy: 'donchian',
        label: 'Donchian breakout',
        metrics: mockMetrics({ totalReturnPct: 12.7, sharpe: 0.72, trades: 7 }),
        inSample: mockMetrics({ totalReturnPct: 9.4, sharpe: 0.81, trades: 4 }),
        outSample: mockMetrics({ totalReturnPct: 3.0, sharpe: 0.44, trades: 3 }),
        tradesIn: 4,
        tradesOut: 3,
      },
    ],
  }

  const mockWatch = ['AAPL', 'NVDA', 'TSLA', 'SPY']

  // One watching alert and one already fired, so the block shows both states.
  let mockAlerts = [
    {
      id: 1,
      symbol: 'AAPL',
      direction: 'above',
      price: 240,
      createdAt: new Date().toISOString(),
      triggeredAt: null,
      triggeredPrice: null,
    },
    {
      id: 2,
      symbol: 'NVDA',
      direction: 'below',
      price: 150,
      createdAt: new Date(Date.now() - 3600_000).toISOString(),
      triggeredAt: new Date(Date.now() - 60_000).toISOString(),
      triggeredPrice: 149.4,
    },
  ]
  let mockAlertId = 3

  /**
   * A tiny stand-in for the Rust loop: it advances one decision per poll while
   * running, so the pane's journal, countdown and halt state can be seen
   * without a session.
   */
  const mockLoop = {
    running: false,
    halted: null as string | null,
    ticks: 0,
    startedAt: null as string | null,
    nextTick: 0,
    equity: 128_450.75,
    dayPlPct: 0.42,
    config: {
      intervalSecs: 60,
      fast: 20,
      slow: 50,
      notional: 1000,
      maxPositions: 4,
      maxDailyLossPct: 3,
      dryRun: true,
      symbols: [] as string[],
      strategy: 'sma' as 'sma' | 'macd' | 'rsi' | 'bollinger',
      atrSizing: false,
      atrMult: 2,
      riskPct: 1,
    },
    decisions: [] as Record<string, unknown>[],
  }

  const MOCK_LOOP_REASONS = [
    { action: 'propose', reason: 'SMA 20 > 50', symbol: 'NVDA' },
    { action: 'hold', reason: 'Holding', symbol: 'AAPL' },
    { action: 'skip', reason: 'No signal', symbol: 'TSLA' },
    { action: 'hold', reason: 'No signal', symbol: 'SPY' },
  ]

  function mockLoopStatus() {
    if (mockLoop.running && Date.now() >= mockLoop.nextTick) {
      const step = MOCK_LOOP_REASONS[mockLoop.ticks % MOCK_LOOP_REASONS.length]
      mockLoop.decisions.unshift({
        at: new Date().toISOString(),
        symbol: step.symbol,
        action: step.action,
        reason: step.reason,
        price: 231.18,
        qty: null,
        notional: null,
        orderId: null,
      })
      mockLoop.ticks += 1
      mockLoop.nextTick = Date.now() + mockLoop.config.intervalSecs * 1000
    }
    return {
      running: mockLoop.running,
      halted: mockLoop.halted,
      startedAt: mockLoop.startedAt,
      ticks: mockLoop.ticks,
      errors: 0,
      nextTickInSecs: mockLoop.running
        ? Math.max(0, Math.round((mockLoop.nextTick - Date.now()) / 1000))
        : null,
      equity: mockLoop.equity,
      dayPlPct: mockLoop.dayPlPct,
      armed: mockLoop.running && !mockLoop.config.dryRun,
      paper: true,
      config: mockLoop.config,
      decisions: mockLoop.decisions.slice(0, 16),
    }
  }

  const handlers: Record<string, MockHandler> = {
    get_session: () => session,
    connect: (args) => {
      const req = (args.req ?? {}) as {
        keyId?: string
        mode?: 'paper' | 'live'
      }
      session.connected = true
      session.paper = req.mode !== 'live'
      session.base_url = session.paper
        ? 'https://paper-api.alpaca.markets'
        : 'https://api.alpaca.markets'
      session.key_id = mask(req.keyId ?? '')
      overview.connected = session.connected
      overview.paper = session.paper
      overview.base_url = session.base_url
      overview.key_id = session.key_id
      return { ...session }
    },
    disconnect: () => {
      session.connected = false
      overview.connected = false
      return { ...session }
    },
    agent_status: () => ({
      configured: agentConfigured,
      model: 'inclusionai/ling-3.2-flash:free',
    }),
    agent_set_key: () => {
      agentConfigured = true
      return { configured: true, model: 'inclusionai/ling-3.2-flash:free' }
    },
    /**
     * Fake turn: stream text, then a tool call, then the answer.
     *
     * The channel arrives as the string `__CHANNEL__:<id>`; `invoke` normally
     * builds that from `Channel.toJSON()`, so the id is resolved back to the
     * registered callback the same way Tauri's runtime does.
     */
    agent_chat: (args) => {
      // `?mock=agent-error` exercises the inline failure path without a key.
      if (new URLSearchParams(window.location.search).get('mock') === 'agent-error') {
        return Promise.reject('OpenRouter rate limit hit — retry in a moment.')
      }

      const raw = args.onEvent
      const serialized =
        raw && typeof (raw as { toJSON?: () => unknown }).toJSON === 'function'
          ? String((raw as { toJSON: () => unknown }).toJSON())
          : String(raw)
      const match = /^__CHANNEL__:(\d+)$/.exec(serialized)
      const callback = match
        ? (w[`_${match[1]}`] as ((payload: unknown) => void) | undefined)
        : undefined
      if (!callback) return Promise.resolve()

      let index = 0
      const emit = (message: Record<string, unknown>) =>
        callback({ index: index++, message })

      const script = [
        { wait: 80, event: { type: 'delta', text: 'Let me check that. ' } },
        {
          wait: 260,
          event: {
            type: 'toolStart',
            id: 'call_mock_1',
            name: 'get_quote',
            arguments: '{"symbol":"AAPL"}',
          },
        },
        {
          wait: 420,
          event: {
            type: 'toolDone',
            id: 'call_mock_1',
            name: 'get_quote',
            result:
              '{"symbol":"AAPL","bid":231.1,"ask":231.14,"last":231.12}',
            isError: false,
          },
        },
        { wait: 220, event: { type: 'delta', text: 'AAPL is at ' } },
        { wait: 90, event: { type: 'delta', text: '**$231.12**.' } },
        {
          wait: 60,
          event: {
            type: 'done',
            text: 'Let me check that. AAPL is at **$231.12**.',
            rounds: 2,
          },
        },
      ]

      let at = 0
      for (const step of script) {
        at += step.wait
        window.setTimeout(() => emit(step.event), at)
      }

      return new Promise((resolve) => window.setTimeout(resolve, at))
    },
    get_overview: () => overview,
    get_bars: () => ({
      symbol: 'AAPL',
      bars,
      next_page_token: null,
    }),
    get_quote: () => ({
      symbol: 'AAPL',
      time: new Date().toISOString(),
      bid: Number((last.close - 0.06).toFixed(2)),
      ask: Number((last.close + 0.06).toFixed(2)),
      bid_size: 12,
      ask_size: 9,
      mid: last.close,
      spreadBps: 5.2,
    }),
    get_account: () => overview.account.data,
    get_clock: () => overview.clock.data,
    list_positions: () => positions,
    list_orders: () => orders,
    get_asset: () => ({ symbol: 'AAPL', tradable: true }),
    list_assets: (args) => {
      const needle = String(args.q ?? '').toUpperCase()
      const all = [
        ['AAPL', 'NASDAQ'],
        ['AMD', 'NASDAQ'],
        ['AMZN', 'NASDAQ'],
        ['GOOGL', 'NASDAQ'],
        ['META', 'NASDAQ'],
        ['MSFT', 'NASDAQ'],
        ['NVDA', 'NASDAQ'],
        ['QQQ', 'ARCA'],
        ['SPY', 'ARCA'],
        ['TSLA', 'NASDAQ'],
      ].map(([symbol, exchange]) => ({
        symbol,
        exchange,
        class: 'us_equity',
        tradable: true,
        fractionable: true,
        shortable: true,
        easy_to_borrow: true,
      }))
      const assets = all.filter((asset) => !needle || asset.symbol.includes(needle))
      return { total: all.length, count: assets.length, assets }
    },
    create_order: () => orders[0],
    cancel_order: (args) => ({
      canceled: typeof args.id === 'string' ? args.id : orders[0].id,
    }),
    close_position: () => ({ symbol: 'AAPL' }),
    get_ui_state: () => ({
      symbol: 'AAPL',
      range: '6M',
      blotterTab: 'positions',
      railWidth: 340,
      blotterHeight: 248,
    }),
    save_ui_state: () => null,
    get_storage_info: () => ({
      path: '~/.local/share/dev.traiding.terminal/storage/traiding.db',
      bytes: 245760,
      bars: 180,
      accounts: 1,
      positions: 3,
      orders: 4,
      quotes: 1,
      backtests: 0,
    }),
    set_stream_symbol: () => null,
    feed_status: () => ({ market: 'live', orders: 'live' }),
    // One plausible read per symbol; the real values come from `src/indicators.rs`.
    get_technicals: () => ({
      close: last.close,
      rsi: 58.4,
      macd: 1.86,
      macdSignal: 1.21,
      macdHistogram: 0.65,
      atr: 4.92,
      atrPct: 2.13,
      bbUpper: last.close * 1.04,
      bbMiddle: last.close * 1.01,
      bbLower: last.close * 0.98,
      bars: bars.length,
    }),
    run_backtest: (args) => mockBacktest((args.req ?? {}) as never),
    sweep_backtest: (args) => {
      const req = (args.req ?? {}) as { symbol?: string; days?: number; strategy?: string }
      const strategy = req.strategy ?? 'sma'
      const label: Record<string, string> = {
        sma: 'SMA crossover',
        macd: 'MACD',
        rsi: 'RSI reversion',
        bollinger: 'Bollinger',
        donchian: 'Donchian breakout',
      }
      const windows: Record<string, Array<[string, Record<string, number>]>> = {
        sma: [
          ['10 / 50', { fast: 10, slow: 50 }],
          ['20 / 50', { fast: 20, slow: 50 }],
          ['15 / 80', { fast: 15, slow: 80 }],
          ['5 / 20', { fast: 5, slow: 20 }],
          ['30 / 100', { fast: 30, slow: 100 }],
        ],
        macd: [
          ['12 / 26', { fast: 12, slow: 26 }],
          ['10 / 30', { fast: 10, slow: 30 }],
          ['8 / 21', { fast: 8, slow: 21 }],
        ],
        rsi: [
          ['14 · 30 / 70', { rsiPeriod: 14, oversold: 30, overbought: 70 }],
          ['10 · 25 / 75', { rsiPeriod: 10, oversold: 25, overbought: 75 }],
        ],
        bollinger: [
          ['20 · 2×', { bbPeriod: 20, bbMultiplier: 2 }],
          ['15 · 2.5×', { bbPeriod: 15, bbMultiplier: 2.5 }],
        ],
        donchian: [
          ['20', { channelPeriod: 20 }],
          ['30', { channelPeriod: 30 }],
          ['15', { channelPeriod: 15 }],
        ],
      }
      const base = windows[strategy] ?? windows.sma
      const rows = base.map(([rowLabel, params], index) => ({
        label: rowLabel,
        totalReturnPct: Number((22.4 - index * 4.3).toFixed(2)),
        sharpe: Number((1.34 - index * 0.21).toFixed(2)),
        maxDrawdownPct: Number((-7.5 - index * 1.9).toFixed(2)),
        trades: 14 - index * 2,
        params,
      }))
      return {
        symbol: req.symbol ?? 'AAPL',
        strategy: label[strategy] ?? 'SMA crossover',
        days: req.days ?? 365,
        evaluated: strategy === 'donchian' ? 6 : 31,
        rows,
      }
    },
    replay_backtest: (args) => mockBacktest((args.req ?? {}) as never),
    list_backtests: () => mockRuns,
    get_backtest: (args) => {
      const id = Number(args.id ?? 1)
      const run = mockRuns.find((candidate) => candidate.id === id) ?? mockRuns[0]
      return mockBacktest({ symbol: run.symbol, days: run.days, mode: run.mode } as never)
    },
    screen_strategies: () => MOCK_SCREEN,
    get_watchlist: () => [...mockWatch],
    list_alerts: () => [...mockAlerts],
    add_alert: (args) => {
      const symbol = typeof args.symbol === 'string' ? args.symbol : 'AAPL'
      const direction = args.direction === 'below' ? 'below' : 'above'
      const price = Number(args.price ?? 0)
      mockAlerts = [
        {
          id: mockAlertId++,
          symbol,
          direction,
          price,
          createdAt: new Date().toISOString(),
          triggeredAt: null,
          triggeredPrice: null,
        },
        ...mockAlerts,
      ]
      return [...mockAlerts]
    },
    remove_alert: (args) => {
      const id = Number(args.id ?? 0)
      mockAlerts = mockAlerts.filter((alert) => alert.id !== id)
      return [...mockAlerts]
    },
    check_alerts: () => [],
    add_watch: (args) => {
      const symbol = typeof args.symbol === 'string' ? args.symbol : ''
      if (symbol && !mockWatch.includes(symbol)) mockWatch.push(symbol)
      return [...mockWatch]
    },
    remove_watch: (args) => {
      const symbol = typeof args.symbol === 'string' ? args.symbol : ''
      const at = mockWatch.indexOf(symbol)
      if (at >= 0) mockWatch.splice(at, 1)
      return [...mockWatch]
    },
    reorder_watch: (args) => {
      const order = (args.symbols ?? []) as string[]
      mockWatch.sort((a, b) => order.indexOf(a) - order.indexOf(b))
      return [...mockWatch]
    },
    watchlist_quotes: () =>
      mockWatch.map((symbol, index) => {
        const price = 231.18 - index * 17.42
        const prev = price * (1 - (index % 3 === 0 ? 0.021 : -0.014) + index * 0.003)
        return {
          symbol,
          price: Number(price.toFixed(2)),
          prevClose: Number(prev.toFixed(2)),
          changePct: Number(((price / prev - 1) * 100).toFixed(2)),
        }
      }),
    loop_status: () => mockLoopStatus(),
    loop_start: (args) => {
      const config = (args.config ?? {}) as typeof mockLoop.config
      mockLoop.config = { ...mockLoop.config, ...config }
      mockLoop.running = true
      mockLoop.halted = null
      mockLoop.ticks = 0
      mockLoop.decisions = []
      mockLoop.startedAt = new Date().toISOString()
      mockLoop.nextTick = Date.now() + 1500
      return mockLoopStatus()
    },
    loop_stop: () => {
      mockLoop.running = false
      mockLoop.halted = 'Stopped'
      return mockLoopStatus()
    },
    loop_log: () => mockLoop.decisions,
    'plugin:event|listen': (args) => {
      const id = Math.floor(Math.random() * 1_000_000)
      const event = typeof args.event === 'string' ? args.event : ''
      const handlerId =
        typeof args.handler === 'string' || typeof args.handler === 'number'
          ? String(args.handler)
          : ''
      const send = (payload: unknown) => {
        const callback = w[`_${handlerId}`]
        if (typeof callback === 'function') {
          ;(callback as (message: MockEvent) => void)({ event, id, payload })
        }
      }
      window.setTimeout(() => {
        if (event === 'stream:status') {
          send({ channel: 'market', state: 'live' })
          send({ channel: 'orders', state: 'live' })
        }
        if (event === 'market:quote') {
          send({
            symbol: 'AAPL',
            time: new Date().toISOString(),
            bid: Number((last.close - 0.06).toFixed(2)),
            ask: Number((last.close + 0.06).toFixed(2)),
            bidSize: 12,
            askSize: 9,
            mid: last.close,
            spreadBps: 5.2,
          })
        }
      }, 120)
      return id
    },
    'plugin:event|unlisten': () => null,
    'plugin:opener|open_url': () => null,
  }

  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: () => {},
  }

  w.__TAURI_INTERNALS__ = {
    invoke: async (command: string, args: MockArgs = {}) => {
      const handler = handlers[command]
      if (!handler) throw `Request failed: ${command}`
      return handler(args)
    },
    transformCallback: (callback: (message: unknown) => void) => {
      const id = Math.floor(Math.random() * 1_000_000)
      w[`_${id}`] = callback
      return id
    },
    // Channel.cleanupCallback calls this once the last message is delivered.
    unregisterCallback: (id: number) => {
      delete w[`_${id}`]
    },
  }

  // Surface the mock in the console so demo data cannot be mistaken for live data.
  console.info(
    `[traiding mock] ${screen}; last close ${last.close} (${change >= 0 ? '+' : ''}${pct.toFixed(2)}%)`,
  )
}
