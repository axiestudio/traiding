/**
 * Backtest pane: two modes over one engine.
 *
 * Auto runs the SMA crossover simulator. Manual hands the decisions to the user
 * and keeps every number in Rust. Both render the same metric grid, so a result
 * is read the same way whichever produced it.
 */

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Selector } from '@astryxdesign/core/Selector'

import { api, apiError, fmtMoney, fmtNum, fmtQty, signed } from '../api'
import type {
  BacktestResult,
  BacktestSummary,
  ScreenResult,
  StrategyId,
  StrategyParams,
  SweepResult,
  SweepRow,
} from '../api'
import { ScreenTable } from './ScreenTable'
import { SweepTable } from './SweepTable'
import { EquityChart } from './EquityChart'
import { MetricsGrid } from './MetricsGrid'
import { MonthlyReturns } from './MonthlyReturns'
import { ReplayPanel } from './ReplayPanel'
import { TradesTable } from './TradesTable'
import { UnderwaterChart } from './UnderwaterChart'

interface BacktestPanelProps {
  symbol: string
}

const RANGES = [
  { value: '365', label: '1Y' },
  { value: '730', label: '2Y' },
  { value: '1825', label: '5Y' },
]

const STRATEGIES = [
  { value: 'sma', label: 'SMA cross' },
  { value: 'macd', label: 'MACD' },
  { value: 'rsi', label: 'RSI reversion' },
  { value: 'bollinger', label: 'Bollinger' },
  { value: 'donchian', label: 'Donchian' },
]

type Mode = 'auto' | 'manual'

/** Stored runs carry an RFC 3339 timestamp; the list only needs the day. */
function stamp(iso: string): string {
  const at = new Date(iso)
  return Number.isNaN(at.getTime())
    ? '—'
    : at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export function BacktestPanel({ symbol }: BacktestPanelProps) {
  const [mode, setMode] = useState<Mode>('auto')

  return (
    <div className="backtest">
      <div className="backtest__heading">
        <span>Backtest</span>
        <span className="backtest__symbol">{symbol}</span>
      </div>

      <SegmentedControl
        label="Mode"
        value={mode}
        onChange={(value) => setMode(value as Mode)}
      >
        <SegmentedControlItem value="auto" label="Auto" />
        <SegmentedControlItem value="manual" label="Manual" />
      </SegmentedControl>

      {/* Both stay mounted so a mode switch never discards a run or a replay. */}
      <div className={mode === 'auto' ? 'backtest__body' : 'rail__hide'}>
        <AutoRun symbol={symbol} />
      </div>
      <div className={mode === 'manual' ? 'backtest__body' : 'rail__hide'}>
        <ReplayPanel symbol={symbol} />
      </div>
    </div>
  )
}

function AutoRun({ symbol }: BacktestPanelProps) {
  const [range, setRange] = useState('365')
  const [fast, setFast] = useState<number | null>(20)
  const [slow, setSlow] = useState<number | null>(50)
  const [cash, setCash] = useState<number | null>(10_000)
  const [feeBps, setFeeBps] = useState<number | null>(0)
  const [slippageBps, setSlippageBps] = useState<number | null>(0)
  const [strategy, setStrategy] = useState<StrategyId>('sma')
  const [rsiPeriod, setRsiPeriod] = useState<number | null>(14)
  const [oversold, setOversold] = useState<number | null>(30)
  const [overbought, setOverbought] = useState<number | null>(70)
  const [bbPeriod, setBbPeriod] = useState<number | null>(20)
  const [bbMultiplier, setBbMultiplier] = useState<number | null>(2)
  const [channelPeriod, setChannelPeriod] = useState<number | null>(20)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<BacktestResult | null>(null)
  const [runKey, setRunKey] = useState(0)
  const [runs, setRuns] = useState<BacktestSummary[]>([])
  const [loadingRun, setLoadingRun] = useState<number | null>(null)
  const [screen, setScreen] = useState<ScreenResult | null>(null)
  const [screening, setScreening] = useState(false)
  const [screenError, setScreenError] = useState('')
  const [sweep, setSweep] = useState<SweepResult | null>(null)
  const [sweeping, setSweeping] = useState(false)
  const [sweepError, setSweepError] = useState('')

  // A result belongs to the symbol it was run on; never leave AAPL numbers
  // sitting under a MSFT chart. The stored history is symbol-agnostic.
  useEffect(() => {
    setResult(null)
    setError('')
  }, [symbol])

  const refreshRuns = useCallback(() => {
    api
      .listBacktests(6)
      .then(setRuns)
      .catch(() => setRuns([]))
  }, [])

  useEffect(() => {
    refreshRuns()
  }, [refreshRuns])

  async function compare() {
    setScreening(true)
    setScreenError('')
    try {
      setScreen(await api.screenStrategies(symbol, Math.max(730, Number(range))))
    } catch (err) {
      setScreen(null)
      setScreenError(apiError(err))
    } finally {
      setScreening(false)
    }
  }

  async function open(id: number) {
    setLoadingRun(id)
    setError('')
    try {
      setResult(await api.getBacktest(id))
      setRunKey((key) => key + 1)
    } catch (err) {
      setError(apiError(err))
    } finally {
      setLoadingRun(null)
    }
  }

  /** Only the fields the chosen strategy actually reads are sent. */
  function params(): StrategyParams {
    if (strategy === 'rsi') {
      return {
        rsiPeriod: Math.round(rsiPeriod ?? 14),
        oversold: oversold ?? 30,
        overbought: overbought ?? 70,
      }
    }
    if (strategy === 'bollinger') {
      return { bbPeriod: Math.round(bbPeriod ?? 20), bbMultiplier: bbMultiplier ?? 2 }
    }
    if (strategy === 'donchian') {
      return { channelPeriod: Math.round(channelPeriod ?? 20) }
    }
    return { fast: Math.round(fast ?? 20), slow: Math.round(slow ?? 50) }
  }

  async function run() {
    await submit(params())
  }

  async function submit(p: StrategyParams) {
    setError('')
    const fastWindow = Math.round(p.fast ?? fast ?? 20)
    const slowWindow = Math.round(p.slow ?? slow ?? 50)
    const usesWindows = strategy === 'sma' || strategy === 'macd'
    if (usesWindows && (fastWindow < 2 || slowWindow <= fastWindow)) {
      setError('Fast must be below slow.')
      return
    }
    if (strategy === 'rsi' && (p.oversold ?? oversold ?? 30) >= (p.overbought ?? overbought ?? 70)) {
      setError('Oversold must be below overbought.')
      return
    }
    if (!cash || cash <= 0) {
      setError('Enter starting cash.')
      return
    }

    setRunning(true)
    try {
      setResult(
        await api.runBacktest({
          symbol,
          mode: 'auto',
          days: Number(range),
          strategy,
          strategyParams: p,
          fast: fastWindow,
          slow: slowWindow,
          initialCash: cash,
          feeBps: feeBps ?? 0,
          slippageBps: slippageBps ?? 0,
        }),
      )
      setRunKey((key) => key + 1)
      refreshRuns()
    } catch (err) {
      setError(apiError(err))
    } finally {
      setRunning(false)
    }
  }

  /** Test the strategy's whole parameter grid over the current range. */
  async function optimise() {
    setSweepError('')
    setSweeping(true)
    try {
      setSweep(
        await api.sweepBacktest({
          symbol,
          days: Number(range),
          strategy,
          initialCash: cash ?? 10_000,
          feeBps: feeBps ?? 0,
          slippageBps: slippageBps ?? 0,
        }),
      )
    } catch (err) {
      setSweepError(apiError(err))
    } finally {
      setSweeping(false)
    }
  }

  /** Adopt one sweep row: mirror it into the form and run it for real. */
  function adopt(row: SweepRow) {
    setFast(row.params.fast ?? null)
    setSlow(row.params.slow ?? null)
    setRsiPeriod(row.params.rsiPeriod ?? 14)
    setOversold(row.params.oversold ?? 30)
    setOverbought(row.params.overbought ?? 70)
    setBbPeriod(row.params.bbPeriod ?? 20)
    setBbMultiplier(row.params.bbMultiplier ?? 2)
    setChannelPeriod(row.params.channelPeriod ?? 20)
    void submit(row.params)
  }

  return (
    <>
      <div className="backtest__strategy">
        <Selector
          label="Strategy"
          options={STRATEGIES}
          value={strategy}
          onChange={(value) => setStrategy(value as StrategyId)}
          isDisabled={running}
        />
        <Selector
          label="Range"
          options={RANGES}
          value={range}
          onChange={setRange}
          isDisabled={running}
        />
      </div>

      <div className="ticket__row">
        {strategy === 'rsi' ? (
          <>
            <NumberInput
              label="RSI period"
              value={rsiPeriod}
              onChange={setRsiPeriod}
              min={2}
              step={1}
              isDisabled={running}
            />
            <NumberInput
              label="Oversold"
              value={oversold}
              onChange={setOversold}
              min={1}
              step={1}
              isDisabled={running}
            />
          </>
        ) : strategy === 'bollinger' ? (
          <>
            <NumberInput
              label="Period"
              value={bbPeriod}
              onChange={setBbPeriod}
              min={2}
              step={1}
              isDisabled={running}
            />
            <NumberInput
              label="Std devs"
              value={bbMultiplier}
              onChange={setBbMultiplier}
              min={0.5}
              step={0.5}
              isDisabled={running}
            />
          </>
        ) : strategy === 'donchian' ? (
          <NumberInput
            label="Channel"
            labelTooltip="Prior-day high / low look-back"
            value={channelPeriod}
            onChange={setChannelPeriod}
            min={2}
            step={1}
            isDisabled={running}
            width="100%"
          />
        ) : (
          <>
            <NumberInput
              label={strategy === 'macd' ? 'Fast EMA' : 'Fast SMA'}
              labelTooltip="Filled next open"
              value={fast}
              onChange={setFast}
              min={2}
              step={1}
              isDisabled={running}
            />
            <NumberInput
              label={strategy === 'macd' ? 'Slow EMA' : 'Slow SMA'}
              value={slow}
              onChange={setSlow}
              min={3}
              step={1}
              isDisabled={running}
            />
          </>
        )}
      </div>

      {strategy === 'rsi' ? (
        <NumberInput
          label="Overbought"
          value={overbought}
          onChange={setOverbought}
          min={51}
          step={1}
          isDisabled={running}
          width="100%"
        />
      ) : null}

      <div className="ticket__row">
        <NumberInput
          label="Starting cash"
          value={cash}
          onChange={setCash}
          min={1}
          step={1000}
          isDisabled={running}
          units="$"
        />
        <NumberInput
          label="Fee (bps)"
          value={feeBps}
          onChange={setFeeBps}
          min={0}
          step={1}
          isDisabled={running}
        />
      </div>

      <NumberInput
        label="Slippage (bps)"
        labelTooltip="Buys fill higher, sells lower"
        value={slippageBps}
        onChange={setSlippageBps}
        min={0}
        step={1}
        isDisabled={running}
        width="100%"
      />

      <Button
        label={running ? 'Running…' : 'Run backtest'}
        variant="primary"
        onClick={run}
        isLoading={running}
        isDisabled={running || !symbol}
        width="100%"
      />

      <Button
        label={sweeping ? 'Testing…' : 'Optimise'}
        variant="secondary"
        onClick={optimise}
        isLoading={sweeping}
        isDisabled={running || sweeping || !symbol}
        width="100%"
      />

      <SweepTable result={sweep} loading={sweeping} error={sweepError} onAdopt={adopt} />

      <ScreenTable
        screen={screen}
        loading={screening}
        error={screenError}
        onCompare={compare}
        onAdopt={(value) => setStrategy(value as StrategyId)}
      />


      {error ? <div className="ticket__error">{error}</div> : null}

      {runs.length > 0 ? (
        <div className="runs">
          <div className="runs__head">Recent</div>
          {runs.map((run) => (
            <button
              type="button"
              key={run.id}
              className="runs__row"
              onClick={() => open(run.id)}
              disabled={loadingRun !== null}
            >
              <span className="runs__date">{stamp(run.createdAt)}</span>
              <span className="runs__symbol">{run.symbol}</span>
              <span className="runs__mode">{run.mode === 'manual' ? 'M' : 'A'}</span>
              <span
                className={`cell-num ${run.totalReturnPct > 0 ? 'up' : run.totalReturnPct < 0 ? 'down' : 'flat'}`}
              >
                {signed(run.totalReturnPct)}%
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {result ? (
        <RunReport key={runKey} result={result} />
      ) : runs.length === 0 ? (
        <div className="backtest__empty">No runs yet</div>
      ) : null}
    </>
  )
}

type ResultTab = 'summary' | 'trades' | 'monthly'

function csvCell(value: string | number): string {
  const text = String(value)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** ISO day from a unix-seconds bar time. */
function csvDay(time: number): string {
  return new Date(time * 1000).toISOString().slice(0, 10)
}

/** Build a CSV of a finished run (metrics + every closed trade) and download it. */
function exportRunCsv(result: BacktestResult) {
  const m = result.metrics
  const lines: string[] = []
  const row = (cells: Array<string | number>) => lines.push(cells.map(csvCell).join(','))

  row(['symbol', result.symbol])
  row(['strategy', result.strategy])
  row(['start', result.start])
  row(['end', result.end])
  for (const key of [
    'totalReturnPct',
    'cagrPct',
    'maxDrawdownPct',
    'sharpe',
    'sortino',
    'winRatePct',
    'profitFactor',
    'trades',
  ] as const) {
    row([key, m[key]])
  }
  lines.push('')
  row(['entry', 'exit', 'entryPrice', 'exitPrice', 'qty', 'pnl', 'returnPct', 'holdingDays'])
  for (const trade of result.closedTrades) {
    row([
      csvDay(trade.entryTime),
      csvDay(trade.exitTime),
      trade.entryPrice,
      trade.exitPrice,
      trade.qty,
      trade.pnl,
      trade.returnPct,
      trade.holdingDays,
    ])
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${result.symbol}-${result.strategy.replace(/\s+/g, '-')}-${result.start}.csv`
  anchor.click()
  URL.revokeObjectURL(url)
}

/** One finished run, split into three readable views instead of a long scroll. */
function RunReport({ result }: { result: BacktestResult }) {
  const [tab, setTab] = useState<ResultTab>('summary')
  const m = result.metrics

  return (
    <>
      <div className="run-head">
        <span className="backtest__meta">
          {result.strategy} · {result.start} – {result.end} · {m.trades} trades
          {result.openPosition ? ' · open' : ''}
        </span>
        <Button
          label="CSV"
          variant="ghost"
          size="sm"
          onClick={() => exportRunCsv(result)}
        />
      </div>

      <SegmentedControl
        label="Report"
        value={tab}
        onChange={(value) => setTab(value as ResultTab)}
        size="sm"
        layout="fill"
      >
        <SegmentedControlItem value="summary" label="Summary" />
        <SegmentedControlItem value="trades" label="Trades" />
        <SegmentedControlItem value="monthly" label="Monthly" />
      </SegmentedControl>

      {tab === 'summary' ? (
        <>
          <MetricsGrid metrics={m} finalEquity={result.finalEquity} />

          <div className="backtest__chart-head">
            <span className="backtest__legend backtest__legend--strategy">Strategy</span>
            <span className="backtest__legend backtest__legend--bench">Buy &amp; hold</span>
          </div>
          <EquityChart points={result.equityCurve} />

          {result.drawdownCurve.length > 0 ? (
            <>
              <div className="backtest__chart-head">
                <span className="backtest__legend backtest__legend--dd">Drawdown</span>
              </div>
              <UnderwaterChart points={result.drawdownCurve} />
            </>
          ) : null}

          {result.openPosition ? (
            <div className="backtest__open">
              Open {fmtQty(result.openPosition.qty)} @ {fmtMoney(result.openPosition.entryPrice)}
            </div>
          ) : null}

          <div className="backtest__meta">
            {fmtNum(m.winRatePct)}% win · {fmtNum(m.exposurePct)}% in market
          </div>
        </>
      ) : tab === 'trades' ? (
        <>
          <div className="trades__stats">
            <span className="trades__stat">
              <em>Avg hold</em>
              <b className="cell-num">{fmtNum(m.avgHoldDays, 0)}d</b>
            </span>
            <span className="trades__stat">
              <em>Best</em>
              <b className="cell-num up">{signed(m.bestTradePct)}%</b>
            </span>
            <span className="trades__stat">
              <em>Worst</em>
              <b className="cell-num down">{signed(m.worstTradePct)}%</b>
            </span>
          </div>
          <TradesTable trades={result.closedTrades} />
        </>
      ) : (
        <MonthlyReturns returns={result.monthlyReturns} />
      )}
    </>
  )
}
