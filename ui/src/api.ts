/**
 * Typed wrappers around the Rust IPC commands.
 *
 * Every command is `Result<T, String>` on the Rust side, so a rejected promise
 * carries the already-clean message produced by `src/error.rs`. Nothing in this
 * file talks to Alpaca directly and no credentials are ever stored here.
 */

import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

// ---------------------------------------------------------------------------
// Wire types — shaped by src/commands.rs
// ---------------------------------------------------------------------------

export interface SessionInfo {
  connected: boolean
  key_id?: string
  base_url?: string
  paper: boolean
}

export interface Bar {
  /** Unix seconds. */
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface BarSeries {
  symbol: string
  bars: Bar[]
  next_page_token: string | null
}

export interface Quote {
  symbol: string
  time: string
  bid: number
  ask: number
  bid_size: number
  ask_size: number
  mid: number
  /** Bid-ask spread in bps of the mid; `0` when one side is missing. */
  spreadBps: number
}

export interface Account {
  id?: string
  status?: string
  currency?: string
  buying_power?: string
  regt_buying_power?: string
  cash?: string
  portfolio_value?: string
  equity?: string
  last_equity?: string
  long_market_value?: string
  short_market_value?: string
  pattern_day_trader?: boolean
  trading_blocked?: boolean
  account_blocked?: boolean
}

export interface Clock {
  timestamp?: string
  is_open?: boolean
  next_open?: string
  next_close?: string
}

export interface Position {
  asset_id?: string
  symbol: string
  exchange?: string
  asset_class?: string
  qty?: string
  quantity?: string
  avg_entry_price?: string
  average_entry_price?: string
  side?: string
  qty_available?: string
  market_value?: string
  cost_basis?: string
  current_price?: string
  lastday_price?: string
  change_today?: string
  unrealized_pl?: string
  unrealized_gain_total?: string
  unrealized_plpc?: string
  unrealized_gain_total_percent?: string
  unrealized_intraday_pl?: string
  unrealized_intraday_plpc?: string
  unrealized_gain_today?: string
  unrealized_gain_today_percent?: string
  /** Astryx's Table requires `Record<string, unknown>` rows. */
  [key: string]: unknown
}

export interface Order {
  id: string
  client_order_id?: string
  created_at?: string
  updated_at?: string
  submitted_at?: string
  filled_at?: string | null
  asset_id?: string
  symbol: string
  exchange?: string
  asset_class?: string
  qty?: string
  filled_qty?: string
  filled_avg_price?: string | null
  order_type?: string
  type?: string
  side?: string
  time_in_force?: string
  limit_price?: string | null
  stop_price?: string | null
  status?: string
  extended_hours?: boolean
  /** Astryx's Table requires `Record<string, unknown>` rows. */
  [key: string]: unknown
}

export interface Section<T> {
  ok: boolean
  data?: T
  error?: string
}

export interface Overview {
  connected: boolean
  key_id?: string
  paper?: boolean
  base_url?: string
  account?: Section<Account>
  clock?: Section<Clock>
  positions?: Section<Position[]>
  orders?: Section<Order[]>
}

export interface AssetRow {
  symbol: string
  exchange: string
  class: string
  tradable: boolean
  fractionable: boolean
  shortable: boolean
  easy_to_borrow: boolean
}

export interface AssetsPage {
  total: number
  count: number
  assets: AssetRow[]
}

export interface UiState {
  symbol: string
  range: string
  blotterTab: string
  railWidth?: number | null
  blotterHeight?: number | null
  /** `lwc` is the bundled chart; `tv` is the TradingView widget. */
  chartEngine?: string | null
  /** `trade`, `backtest` or `agent` — the rail pane that was open. */
  railTab?: string | null
  /** TradingView surface: the widget, its format and its option overrides. */
  tvWidget?: string | null
  tvFormat?: string | null
  tvOptions?: Record<string, string> | null
}

export interface StorageStats {
  path: string
  bytes: number
  bars: number
  accounts: number
  positions: number
  orders: number
  quotes: number
  backtests: number
}

export interface StreamQuote {
  symbol: string
  time: string
  bid: number
  ask: number
  bidSize: number
  askSize: number
  mid: number
  spreadBps: number
}

export interface StreamTrade {
  symbol: string
  time: string
  price: number
  size: number
}

export interface StreamStatus {
  channel: 'market' | 'orders'
  state: 'connecting' | 'live' | 'offline'
}

export interface FeedStatus {
  market: StreamStatus['state']
  orders: StreamStatus['state']
}

export interface OrderUpdateEvent {
  event: string
  order: Order
}

export type BacktestMode = 'auto' | 'manual'
export type TradeSide = 'buy' | 'sell'

/** One manual replay decision. A missing `qty` means "all of it". */
/** What a manual decision does to the position. */
export type ExecutionIntent = 'open' | 'close'

/**
 * One manual decision. Size is resolved by the engine, never here: `qty` wins
 * over `notional`, which wins over `percent`; none means all of it.
 *
 * `open` + `buy` goes long, `open` + `sell` goes short, `close` + `sell` sells a
 * long and `close` + `buy` covers a short.
 */
export interface Execution {
  time: number
  side: TradeSide
  /** Defaults to `open` on the Rust side. */
  intent?: ExecutionIntent
  qty?: number | null
  notional?: number | null
  /** Percent of equity on an open, of the position on a close. */
  percent?: number | null
}

export interface BacktestRequest {
  symbol: string
  /** Defaults to `auto` on the Rust side, so older callers keep working. */
  mode?: BacktestMode
  days: number
  strategy?: StrategyId
  strategyParams?: StrategyParams
  fast?: number
  slow?: number
  initialCash: number
  feeBps?: number
  slippageBps?: number
  executions?: Execution[]
}

export interface EquityPoint {
  time: number
  equity: number
  benchmark: number
}

/** One point of the underwater curve; `pct` is always <= 0. */
export interface DrawdownPoint {
  time: number
  pct: number
}

/** One calendar month's return, `pct` from the previous month's close. */
export interface MonthReturn {
  year: number
  /** 1–12. */
  month: number
  pct: number
}

export interface ClosedTrade {
  entryTime: number
  exitTime: number
  entryPrice: number
  exitPrice: number
  qty: number
  pnl: number
  returnPct: number
  holdingDays: number
}

export interface OpenPosition {
  entryTime: number
  entryPrice: number
  qty: number
  currentPrice: number
  unrealizedPnl: number
}

/** Every percentage is percentage points. */
export interface Metrics {
  totalReturnPct: number
  benchmarkReturnPct: number
  /** Total return minus the benchmark's: what the strategy earned. */
  alphaPct: number
  cagrPct: number
  maxDrawdownPct: number
  drawdownDays: number
  sharpe: number
  sortino: number
  calmar: number
  winRatePct: number
  profitFactor: number
  avgWinPct: number
  avgLossPct: number
  expectancyPct: number
  exposurePct: number
  longestWinStreak: number
  longestLossStreak: number
  trades: number
  wins: number
  losses: number
  /** Average holding period in days across closed trades. */
  avgHoldDays: number
  /** Best and worst round-trip return in percent. */
  bestTradePct: number
  worstTradePct: number
}

/** One loop tick's decision for one symbol. Every tick journals every symbol. */
export interface LoopDecision {
  at: string
  symbol: string
  action: 'buy' | 'sell' | 'propose' | 'hold' | 'skip' | 'halt' | 'error'
  reason: string
  price: number | null
  qty: number | null
  notional: number | null
  orderId: string | null
}

/** Latest indicator read for one symbol, from `src/indicators.rs`. */
export interface Technicals {
  close: number
  rsi: number | null
  macd: number | null
  macdSignal: number | null
  macdHistogram: number | null
  atr: number | null
  atrPct: number | null
  bbUpper: number | null
  bbMiddle: number | null
  bbLower: number | null
  bars: number
}

/** Windows and thresholds for a strategy. All optional: Rust fills defaults. */
export interface StrategyParams {
  fast?: number
  slow?: number
  rsiPeriod?: number
  oversold?: number
  overbought?: number
  bbPeriod?: number
  bbMultiplier?: number
  channelPeriod?: number
}

/** One parameter set from a sweep, with its headline metrics. */
export interface SweepRow {
  label: string
  totalReturnPct: number
  sharpe: number
  maxDrawdownPct: number
  trades: number
  params: StrategyParams
}

export interface SweepResult {
  symbol: string
  strategy: string
  days: number
  evaluated: number
  rows: SweepRow[]
}

/** How many parameter sets a sweep tests before ranking; mirrors the Rust cap. */
export const SWEEP_LIMIT = 12

export type StrategyId = 'sma' | 'macd' | 'rsi' | 'bollinger' | 'donchian'

export interface LoopConfig {
  intervalSecs: number
  fast: number
  slow: number
  notional: number
  maxPositions: number
  maxDailyLossPct: number
  dryRun: boolean
  symbols: string[]
  strategy: StrategyId
  atrSizing: boolean
  atrMult: number
  riskPct: number
}

export interface LoopStatus {
  running: boolean
  halted: string | null
  startedAt: string | null
  ticks: number
  errors: number
  nextTickInSecs: number | null
  equity: number | null
  dayPlPct: number | null
  /** True when orders may actually be sent. Never true on a live account. */
  armed: boolean
  paper: boolean
  config: LoopConfig
  decisions: LoopDecision[]
}

/** One price alert. Fires once when the tape reaches `price`. */
export interface Alert {
  id: number
  symbol: string
  direction: 'above' | 'below'
  price: number
  createdAt: string
  triggeredAt?: string | null
  triggeredPrice?: number | null
}

/** One row of the watch strip. Prices are `null` until a snapshot arrives. */
export interface WatchRow {
  symbol: string
  price: number | null
  prevClose: number | null
  changePct: number | null
}

/** One strategy's score across the full window, the test half and the holdout. */
export interface ScreenRow {
  strategy: StrategyId
  label: string
  metrics: Metrics
  inSample: Metrics
  outSample: Metrics
  tradesIn: number
  tradesOut: number
}

/** All strategies scored on one symbol, ranked by holdout Sharpe. */
export interface ScreenResult {
  symbol: string
  days: number
  start: string
  end: string
  splitDate: string
  splitPct: number
  rows: ScreenRow[]
  fees: number
  slippage: number
}

/** One stored run, as the history list needs it. */
export interface BacktestSummary {
  id: number
  createdAt: string
  symbol: string
  strategy: string
  mode: BacktestMode
  days: number
  totalReturnPct: number
  maxDrawdownPct: number
  trades: number
}

/** A priced manual decision, so the pane can rewind without recomputing. */
export interface Decision {
  time: number
  side: TradeSide
  intent: ExecutionIntent
  qty: number
  price: number
  fee: number
  cashAfter: number
  /** Signed: positive long, negative short, zero flat. */
  qtyAfter: number
  equityAfter: number
  /** Realised P/L on a close; absent on an open. */
  pnl?: number | null
}

/** A manual decision the engine refused. */
export interface Rejection {
  time: number
  side: TradeSide
  reason: string
}

export interface BacktestResult {
  mode: BacktestMode
  symbol: string
  strategy: string
  start: string
  end: string
  days: number
  initialCash: number
  finalEquity: number
  metrics: Metrics
  equityCurve: EquityPoint[]
  closedTrades: ClosedTrade[]
  openPosition: OpenPosition | null
  decisions: Decision[]
  rejections: Rejection[]
  manualVsBenchmarkPct: number
  /** One point per equity bar; empty for runs stored before this field existed. */
  drawdownCurve: DrawdownPoint[]
  /** Calendar-month returns derived from the equity curve. */
  monthlyReturns: MonthReturn[]
}

export interface CreateOrderRequest {
  symbol: string
  side: 'buy' | 'sell'
  type: 'market' | 'limit' | 'stop' | 'stop_limit' | 'trailing_stop'
  qty?: number
  notional?: number
  limitPrice?: number
  stopPrice?: number
  /** Trail percent for a trailing-stop order. */
  trailPercent?: number
  timeInForce?: 'day' | 'gtc' | 'ioc' | 'fok'
  extendedHours?: boolean
  /** Bracket exit legs; both must be set together. Equities only. */
  takeProfit?: number
  stopLoss?: number
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export const api = {
  getSession: () => invoke<SessionInfo>('get_session'),

  connect: (keyId: string, secret: string, mode: 'paper' | 'live') =>
    invoke<SessionInfo>('connect', { req: { keyId, secret, mode } }),

  disconnect: () => invoke<SessionInfo>('disconnect'),

  getOverview: () => invoke<Overview>('get_overview'),

  getAccount: () => invoke<Account>('get_account'),

  getClock: () => invoke<Clock>('get_clock'),

  listPositions: () => invoke<Position[]>('list_positions'),

  closePosition: (symbol: string) => invoke<unknown>('close_position', { symbol }),

  listOrders: (status: 'open' | 'closed' | 'all' = 'all', limit = 100) =>
    invoke<Order[]>('list_orders', { status, limit }),

  createOrder: (req: CreateOrderRequest) => invoke<Order>('create_order', { req }),

  cancelOrder: (id: string) => invoke<{ canceled: string }>('cancel_order', { id }),

  listAssets: (q = '', limit = 25, refresh = false) =>
    invoke<AssetsPage>('list_assets', { q, limit, refresh }),

  getAsset: (symbol: string) => invoke<unknown>('get_asset', { symbol }),

  getBars: (symbol: string, timeframe: string, days: number) =>
    invoke<BarSeries>('get_bars', { symbol, timeframe, days }),

  getQuote: (symbol: string) => invoke<Quote>('get_quote', { symbol }),

  getFeedStatus: () => invoke<FeedStatus>('feed_status'),

  setStreamSymbol: (symbol: string) => invoke<void>('set_stream_symbol', { symbol }),

  runBacktest: (req: BacktestRequest) =>
    invoke<BacktestResult>('run_backtest', { req }),

  /** Evaluate a manual replay without storing it. Cheap enough to call per click. */
  replayBacktest: (req: BacktestRequest) =>
    invoke<BacktestResult>('replay_backtest', { req }),

  listBacktests: (limit = 8) => invoke<BacktestSummary[]>('list_backtests', { limit }),

  getBacktest: (id: number) => invoke<BacktestResult>('get_backtest', { id }),

  /** Test every parameter set in a strategy's grid; nothing is stored. */
  sweepBacktest: (req: {
    symbol: string
    days?: number
    strategy?: string
    initialCash?: number
    feeBps?: number
    slippageBps?: number
  }) => invoke<SweepResult>('sweep_backtest', { req }),

  getWatchlist: () => invoke<string[]>('get_watchlist'),

  addWatch: (symbol: string) => invoke<string[]>('add_watch', { symbol }),

  removeWatch: (symbol: string) => invoke<string[]>('remove_watch', { symbol }),

  reorderWatch: (symbols: string[]) => invoke<string[]>('reorder_watch', { symbols }),

  watchlistQuotes: () => invoke<WatchRow[]>('watchlist_quotes'),

  listAlerts: () => invoke<Alert[]>('list_alerts'),

  addAlert: (symbol: string, direction: 'above' | 'below', price: number) =>
    invoke<Alert[]>('add_alert', { symbol, direction, price }),

  removeAlert: (id: number) => invoke<Alert[]>('remove_alert', { id }),

  checkAlerts: () => invoke<Alert[]>('check_alerts'),

  loopStatus: () => invoke<LoopStatus>('loop_status'),

  loopStart: (config: LoopConfig) => invoke<LoopStatus>('loop_start', { config }),

  loopStop: () => invoke<LoopStatus>('loop_stop'),

  loopLog: (limit = 40) => invoke<LoopDecision[]>('loop_log', { limit }),

  getTechnicals: (symbol: string, days = 220) =>
    invoke<Technicals>('get_technicals', { symbol, days }),

  screenStrategies: (symbol: string, days = 730, splitPct = 70) =>
    invoke<ScreenResult>('screen_strategies', { symbol, days, splitPct }),

  getUiState: () => invoke<UiState>('get_ui_state'),

  saveUiState: (state: UiState) => invoke<void>('save_ui_state', { req: state }),

  getStorageInfo: () => invoke<StorageStats>('get_storage_info'),
}

/**
 * Tauri events carry `{ event, id, payload }`; the app only wants the payload.
 * Kept here so components never import `@tauri-apps/api/event` directly.
 */
export function onEvent<T>(event: string, handler: (payload: T) => void): Promise<UnlistenFn> {
  return listen<T>(event, (message) => handler(message.payload))
}

/**
 * Tauri rejects with the Rust `String`, but a transport hiccup can surface as
 * an Error or a bare object, so normalise everything to a displayable message.
 */
export function apiError(err: unknown): string {
  if (typeof err === 'string') return err
  if (err instanceof Error) return err.message
  if (err && typeof err === 'object' && 'message' in err) {
    const message = (err as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return 'Request failed.'
}

// ---------------------------------------------------------------------------
// Formatting helpers shared by the panes
// ---------------------------------------------------------------------------

/** Crypto pairs use a slash (`PAXG/USD`); everything else is an equity. */
export function isCrypto(symbol: string): boolean {
  return symbol.includes('/')
}

export function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

export function fmtMoney(value: unknown, digits = 2): string {
  const n = num(value)
  if (n === null) return '—'
  return n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function fmtNum(value: unknown, digits = 2): string {
  const n = num(value)
  if (n === null) return '—'
  return n.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

/** Alpaca's snake_case enums: `stop_limit` -> `Stop limit`. */
export function sentenceCase(value: string): string {
  const lower = value.replace(/_/g, ' ').toLowerCase()
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

/** Share counts: up to four decimals, but never trailing zeroes. */
export function fmtQty(value: unknown): string {
  const n = num(value)
  if (n === null) return '—'
  return n.toLocaleString('en-US', { maximumFractionDigits: 4 })
}

export function signed(value: number, digits = 2): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return sign + fmtNum(Math.abs(value), digits)
}
