/**
 * Dev-only Tauri IPC mock for visual checks.
 *
 * Load it as a page init script before the app:
 *
 *   npm --prefix ui run dev
 *   agent-browser open --init-script tools/ui-mock/mock-tauri.js http://localhost:1420
 *
 * It is not imported by the app and never ships in the bundle. URL flags:
 *   ?mock=connect  start disconnected and show the connect dialog
 *   ?mock=live     connected with live-trading styling
 */

;(() => {
  const params = new URLSearchParams(window.location.search)
  const screen = params.get('mock') || 'connected'
  const paper = screen !== 'live'

  const session = {
    connected: screen !== 'connect',
    key_id: paper ? 'PKTE…3456' : 'AKTE…3456',
    base_url: paper
      ? 'https://paper-api.alpaca.markets'
      : 'https://api.alpaca.markets',
    paper,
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
    },
    {
      symbol: 'NVDA',
      qty: '40',
      avg_entry_price: '121.85',
      current_price: '178.42',
      market_value: '7136.80',
      unrealized_pl: '2262.80',
      unrealized_plpc: '0.4643',
    },
    {
      symbol: 'TSLA',
      qty: '25',
      avg_entry_price: '248.10',
      current_price: '234.66',
      market_value: '5866.50',
      unrealized_pl: '-336.00',
      unrealized_plpc: '-0.0542',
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
      created_at: '2026-11-18T16:12:00Z',
    },
  ]

  const overview = {
    connected: true,
    key_id: session.key_id,
    paper,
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
  const bars = []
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

  // Anchor the series to the position price so the screenshot is coherent.
  const scale = 231.18 / bars[bars.length - 1].close
  for (const bar of bars) {
    bar.open = Number((bar.open * scale).toFixed(2))
    bar.high = Number((bar.high * scale).toFixed(2))
    bar.low = Number((bar.low * scale).toFixed(2))
    bar.close = Number((bar.close * scale).toFixed(2))
  }

  const last = bars[bars.length - 1]
  const prompt = bars[bars.length - 2]
  const change = last.close - prompt.close
  const pct = (change / prompt.close) * 100

  const handlers = {
    get_session: () => session,
    agent_status: () => ({
      configured: true,
      model: 'inclusionai/ling-3.2-flash:free',
    }),
    /**
     * Fake turn: stream text, then a tool call, then the answer.
     *
     * The channel arrives as the string `__CHANNEL__:<id>`; `invoke` normally
     * builds that from `Channel.toJSON()`, so the id is resolved back to the
     * registered callback the same way Tauri's runtime does.
     */
    agent_chat: (args) => {
      // Real `invoke` serialises a Channel through `toJSON()`; this mock sees the
      // instance itself, so both shapes are handled.
      const raw = args?.onEvent
      const serialized =
        raw && typeof raw.toJSON === 'function' ? raw.toJSON() : String(raw)
      window.__agentMockDebug = {
        keys: Object.keys(args ?? {}),
        onEventType: typeof raw,
        serialized,
      }
      const match = /^__CHANNEL__:(\d+)$/.exec(serialized)
      const callback = match ? window[`_${match[1]}`] : null
      window.__agentMockDebug.callback = typeof callback
      if (!callback) return Promise.resolve()

      const emit = (message) =>
        callback({ index: emit.index++, message })
      emit.index = 0

      const script = [
        { wait: 80, event: { type: 'delta', text: 'Checking the market. ' } },
        {
          wait: 260,
          event: {
            type: 'toolStart',
            id: 'call_mock_1',
            name: 'cli_clock',
            arguments: '{}',
          },
        },
        {
          wait: 420,
          event: {
            type: 'toolDone',
            id: 'call_mock_1',
            name: 'cli_clock',
            result:
              '{"is_open":false,"next_open":"2026-11-19T09:30:00-05:00","next_close":"2026-11-19T16:00:00-05:00"}',
            isError: false,
          },
        },
        {
          wait: 200,
          event: {
            type: 'toolStart',
            id: 'call_mock_2',
            name: 'cli_snapshot',
            arguments: '{"symbol":"AAPL"}',
          },
        },
        {
          wait: 380,
          event: {
            type: 'toolDone',
            id: 'call_mock_2',
            name: 'cli_snapshot',
            result:
              '{"latestTrade":{"p":231.12},"latestQuote":{"ap":231.14,"bp":231.10},"dailyBar":{"c":231.12,"v":48210134}}',
            isError: false,
          },
        },
        { wait: 220, event: { type: 'delta', text: 'The market is closed; ' } },
        { wait: 90, event: { type: 'delta', text: 'AAPL last traded at $231.12.' } },
        {
          wait: 60,
          event: {
            type: 'done',
            text: 'Checking the market. The market is closed; AAPL last traded at $231.12.',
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
    }),
    get_account: () => overview.account.data,
    get_clock: () => overview.clock.data,
    list_positions: () => positions,
    list_orders: () => orders,
    get_asset: () => ({ symbol: 'AAPL', tradable: true }),
    list_assets: () => ({ total: 1, count: 1, assets: [] }),
    create_order: () => orders[0],
    cancel_order: (args) => ({ canceled: args?.id ?? orders[0].id }),
    close_position: () => ({ symbol: 'AAPL' }),
    disconnect: () => ({ connected: false, paper: true }),
    get_ui_state: () => ({ symbol: 'AAPL', range: '6M', blotterTab: 'positions' }),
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
    run_backtest: (args) => {
      const req = args?.req ?? {}
      const fast = req.fast ?? 20
      const slow = req.slow ?? 50
      const initial = req.initialCash ?? 10000
      const points = bars.map((bar, index) => {
        const progress = index / Math.max(1, bars.length - 1)
        const equity = initial * (1 + progress * 0.18 + Math.sin(index / 11) * 0.03)
        const benchmark = initial * (bar.close / bars[0].close)
        return {
          time: bar.time,
          equity: Number(equity.toFixed(2)),
          benchmark: Number(benchmark.toFixed(2)),
        }
      })
      const final = points[points.length - 1]
      const closes = bars.slice(-8)
      const closedTrades = closes.slice(0, 5).map((bar, index) => {
        const pnl = index % 3 === 2 ? -42.5 : 118.4 + index * 21
        return {
          entryTime: bar.time - 3 * 86_400,
          exitTime: bar.time,
          entryPrice: Number((bar.close - 4).toFixed(2)),
          exitPrice: bar.close,
          qty: 12.5,
          pnl,
          returnPct: (pnl / (initial / 10)) * 100,
        }
      })
      return {
        symbol: req.symbol ?? 'AAPL',
        strategy: 'SMA crossover',
        fast,
        slow,
        days: req.days ?? 365,
        start: new Date(bars[0].time * 1000).toISOString().slice(0, 10),
        end: new Date(final.time * 1000).toISOString().slice(0, 10),
        initialCash: initial,
        finalEquity: final.equity,
        totalReturnPct: ((final.equity / initial) - 1) * 100,
        benchmarkReturnPct: ((final.benchmark / initial) - 1) * 100,
        maxDrawdownPct: -12.4,
        winRatePct: 66.7,
        trades: closedTrades.length,
        wins: 4,
        equityCurve: points,
        closedTrades,
        openPosition: null,
      }
    },
    /**
     * Manual replay, mirrored for screenshots.
     *
     * Same contract as src/backtest.rs: close fill, intent open/close, size from
     * qty | notional | percent | all, cash-secured short. Kept small on purpose —
     * it exists so a capture shows real accounts, not so it can be trusted.
     */
    replay_backtest: (args) => {
      const req = args?.req ?? {}
      const initial = req.initialCash ?? 10000
      const feeRate = (req.feeBps ?? 0) / 10000
      const slipRate = (req.slippageBps ?? 0) / 10000
      const floor4 = (value) => Math.floor(value * 10000) / 10000
      const fill = (price, side) => (side === 'buy' ? price * (1 + slipRate) : price * (1 - slipRate))

      let cash = initial
      let qty = 0
      let lot = null // { time, price, qty, cost } where cost is the entry basis
      let exposureBars = 0
      const decisions = []
      const rejections = []
      const closed = []
      const curve = []

      const byTime = new Map()
      for (const exec of req.executions ?? []) {
        const list = byTime.get(exec.time) ?? []
        list.push(exec)
        byTime.set(exec.time, list)
      }

      const equityAt = (at) => cash + qty * at
      const push = (bar, side, intent, size, price, fee, pnl) => {
        decisions.push({
          time: bar.time,
          side,
          intent,
          qty: size,
          price,
          fee,
          cashAfter: cash,
          qtyAfter: qty,
          equityAfter: equityAt(bar.close),
          pnl,
        })
      }

      for (const bar of bars) {
        for (const exec of byTime.get(bar.time) ?? []) {
          const intent = exec.intent ?? 'open'
          const side = exec.side
          const held = Math.abs(qty)
          const equity = equityAt(bar.close)
          const price = fill(bar.close, side)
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

          let want
          if (exec.qty) want = exec.qty
          else if (exec.notional) want = exec.notional / price
          else if (exec.percent)
            want =
              intent === 'open'
                ? (equity * exec.percent) / 100 / price
                : (held * exec.percent) / 100
          else want = intent === 'close' ? held : cash / (price * (1 + feeRate))
          const size = floor4(intent === 'close' ? Math.min(want, held) : want)
          if (size <= 0) {
            rejections.push({ time: bar.time, side, reason: 'Too small' })
            continue
          }

          const notional = size * price
          const fee = notional * feeRate
          if (intent === 'open' && notional + fee > cash + 1e-9) {
            rejections.push({ time: bar.time, side, reason: 'Above cash' })
            continue
          }

          if (intent === 'open') {
            cash += side === 'buy' ? -(notional + fee) : notional - fee
            qty += side === 'buy' ? size : -size
            const sameSide = lot && Math.sign(lot.qty) === Math.sign(qty)
            lot = sameSide
              ? {
                  time: lot.time,
                  price: (lot.price * Math.abs(lot.qty) + notional) / Math.abs(qty),
                  qty,
                  cost: lot.cost + notional + fee,
                }
              : { time: bar.time, price, qty, cost: notional + fee }
            push(bar, side, intent, size, price, fee, null)
            continue
          }

          const share = size / held
          const entry = lot ?? { time: bar.time, price, cost: 0 }
          const cost = entry.cost * share
          const pnl = side === 'sell' ? notional - fee - cost : cost - notional - fee
          cash += side === 'sell' ? notional - fee : -(notional + fee)
          qty += side === 'sell' ? -size : size
          lot = qty === 0 ? null : { ...entry, qty, cost: entry.cost - cost }
          closed.push({
            entryTime: entry.time,
            exitTime: bar.time,
            entryPrice: entry.price,
            exitPrice: price,
            qty: size,
            pnl,
            returnPct: cost > 0 ? (pnl / cost) * 100 : 0,
            holdingDays: Math.round((bar.time - entry.time) / 86400),
          })
          push(bar, side, intent, size, price, fee, pnl)
        }

        if (Math.abs(qty) > 1e-9) exposureBars += 1
        curve.push({
          time: bar.time,
          equity: equityAt(bar.close),
          benchmark: initial * (bar.close / bars[0].close),
        })
      }

      const final = curve[curve.length - 1]?.equity ?? initial
      let peak = initial
      let maxDrawdownPct = 0
      let drawdownDays = 0
      let run = 0
      for (const point of curve) {
        peak = Math.max(peak, point.equity)
        const dd = peak > 0 ? ((point.equity - peak) / peak) * 100 : 0
        maxDrawdownPct = Math.min(maxDrawdownPct, dd)
        run = dd < -1e-9 ? run + 1 : 0
        drawdownDays = Math.max(drawdownDays, run)
      }
      const wins = closed.filter((trade) => trade.pnl > 0)
      const losses = closed.filter((trade) => trade.pnl < 0)
      const gross = (rows) => rows.reduce((sum, trade) => sum + Math.abs(trade.pnl), 0)
      const last = bars[bars.length - 1]
      return {
        mode: 'manual',
        symbol: req.symbol ?? 'AAPL',
        strategy: 'Manual replay',
        start: new Date(bars[0].time * 1000).toISOString().slice(0, 10),
        end: new Date(last.time * 1000).toISOString().slice(0, 10),
        days: req.days ?? 365,
        initialCash: initial,
        finalEquity: final,
        metrics: {
          totalReturnPct: (final / initial - 1) * 100,
          benchmarkReturnPct: (last.close / bars[0].close - 1) * 100,
          alphaPct: (final / initial - last.close / bars[0].close) * 100,
          cagrPct: (Math.pow(final / initial, 365 / Math.max(1, curve.length - 1)) - 1) * 100,
          maxDrawdownPct,
          drawdownDays,
          sharpe: 0.94,
          sortino: 1.32,
          calmar: maxDrawdownPct === 0 ? 0 : (final / initial - 1) * 100 / Math.abs(maxDrawdownPct),
          winRatePct: closed.length ? (wins.length / closed.length) * 100 : 0,
          profitFactor: losses.length ? gross(wins) / gross(losses) : 0,
          avgWinPct: wins.length ? wins.reduce((s, t) => s + t.returnPct, 0) / wins.length : 0,
          avgLossPct: losses.length ? losses.reduce((s, t) => s + t.returnPct, 0) / losses.length : 0,
          expectancyPct: 0,
          exposurePct: bars.length ? (exposureBars / bars.length) * 100 : 0,
          longestWinStreak: 1,
          longestLossStreak: 0,
          trades: closed.length,
          wins: wins.length,
          losses: losses.length,
          avgHoldDays: 0,
          bestTradePct: 0,
          worstTradePct: 0,
        },
        equityCurve: curve,
        closedTrades: closed,
        openPosition:
          lot && Math.abs(qty) > 1e-9
            ? {
                entryTime: lot.time,
                entryPrice: lot.price,
                qty,
                currentPrice: last.close,
                unrealizedPnl:
                  qty > 0 ? qty * last.close - lot.cost : lot.cost + qty * last.close,
              }
            : null,
        decisions,
        rejections,
        manualVsBenchmarkPct: (final / initial - last.close / bars[0].close) * 100,
        drawdownCurve: [],
        monthlyReturns: [],
      }
    },
    'plugin:event|listen': (args) => {
      const id = Math.floor(Math.random() * 1_000_000)
      const send = (payload) => {
        const callback = window[`_${args.handler}`]
        if (typeof callback === 'function') callback({ event: args.event, id, payload })
      }
      window.setTimeout(() => {
        if (args.event === 'stream:status') {
          send({ channel: 'market', state: 'live' })
          send({ channel: 'orders', state: 'live' })
        }
        if (args.event === 'market:quote') {
          send({
            symbol: 'AAPL',
            time: new Date().toISOString(),
            bid: Number((last.close - 0.06).toFixed(2)),
            ask: Number((last.close + 0.06).toFixed(2)),
            bidSize: 12,
            askSize: 9,
            mid: last.close,
          })
        }
      }, 120)
      return id
    },
    'plugin:event|unlisten': () => null,
    'plugin:opener|open_url': () => null,
  }

  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: () => {},
  }

  window.__TAURI_INTERNALS__ = {
    invoke: async (command, args) => {
      const handler = handlers[command]
      if (!handler) throw `Request failed: ${command}`
      return handler(args)
    },
    transformCallback: (callback) => {
      const id = Math.floor(Math.random() * 1_000_000)
      window[`_${id}`] = callback
      return id
    },
    // Channel.cleanupCallback calls this once the last message is delivered.
    unregisterCallback: (id) => {
      delete window[`_${id}`]
    },
  }

  // Surface the mock in the console so a screenshot cannot be mistaken for live data.
  console.info(
    `[traiding mock] ${screen}; last close ${last.close} (${change >= 0 ? '+' : ''}${pct.toFixed(2)}%)`,
  )
})()
