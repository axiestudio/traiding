/**
 * Manual replay: the user is the signal.
 *
 * The pane owns the cursor and the decision list; Rust owns every number. A
 * decision carries an intent (open or close), a side and one size (shares,
 * notional or percent), and the engine resolves it at that bar's close — so the
 * pane never prices a fill, sizes a lot or computes equity.
 *
 * Stepping is the core interaction: forward reveals the next candle, back hides
 * it again, and every number on screen is read off the curve at the cursor.
 * Rewinding never recomputes anything.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Slider } from '@astryxdesign/core/Slider'
import type { SeriesMarker, Time } from 'lightweight-charts'

import { api, apiError, fmtMoney, fmtNum, fmtQty, signed } from '../api'
import type {
  BacktestResult,
  Bar,
  Decision,
  Execution,
  ExecutionIntent,
  TradeSide,
} from '../api'
import { EquityChart } from './EquityChart'
import { MetricsGrid } from './MetricsGrid'
import { PriceChart } from './PriceChart'

const RANGES = [
  { value: '365', label: '1Y' },
  { value: '730', label: '2Y' },
  { value: '1825', label: '5Y' },
]

const PAGE = 20
const START_CASH = 10_000
/** Candles held on screen; one step rolls one in from the right. */
const WINDOW = 40
const PLAY_MS = 420

type SizeMode = 'qty' | 'notional' | 'percent'
type View = 'price' | 'equity'

const SIZE_LABELS: Record<SizeMode, string> = {
  qty: 'Qty',
  notional: 'Notional',
  percent: 'Percent',
}

const SIZE_UNITS: Record<SizeMode, string | undefined> = {
  qty: undefined,
  notional: '$',
  percent: '%',
}

const EXIT_COLOR = '#8b93a3'

export function ReplayPanel({ symbol }: { symbol: string }) {
  const [range, setRange] = useState('365')
  const [cash, setCash] = useState<number | null>(START_CASH)
  const [accountEquity, setAccountEquity] = useState<number | null>(null)
  const [sizeMode, setSizeMode] = useState<SizeMode>('qty')
  const [sizeValue, setSizeValue] = useState<number | null>(10)
  const [bars, setBars] = useState<Bar[]>([])
  const [cursor, setCursor] = useState(0)
  const [executions, setExecutions] = useState<Execution[]>([])
  const [result, setResult] = useState<BacktestResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [view, setView] = useState<View>('price')
  const [error, setError] = useState('')
  const paneRef = useRef<HTMLDivElement | null>(null)
  const loadRef = useRef(0)
  const evalRef = useRef(0)

  // A different symbol or range is a different study: drop the decisions.
  useEffect(() => {
    setExecutions([])
    setResult(null)
    setPlaying(false)
    setError('')
  }, [symbol, range])

  // The starting balance is the account's own equity, so a replay is measured
  // against the capital the user actually trades. A failed read is silent: the
  // field keeps its value and the run still works.
  useEffect(() => {
    let live = true
    api
      .getAccount()
      .then((account) => {
        if (!live) return
        const value = Number(account.equity ?? account.portfolio_value)
        if (!Number.isFinite(value) || value <= 0) return
        setAccountEquity(value)
        setCash((prev) => (prev === START_CASH ? Math.floor(value) : prev))
      })
      .catch(() => {
        // No account: manual cash is still editable.
      })
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    const started = Date.now()
    const id = ++loadRef.current
    setLoading(true)
    setError('')
    api
      .getBars(symbol, '1Day', Number(range))
      .then((series) => {
        if (id !== loadRef.current) return
        setBars(series.bars)
        // Start far enough in that the chart has a candle to show, and far
        // enough out that the user has seen the set-up before deciding.
        setCursor(Math.min(WINDOW, Math.max(0, series.bars.length - 1)))
      })
      .catch((err) => {
        if (id !== loadRef.current) return
        setBars([])
        setError(apiError(err))
      })
      .finally(() => {
        if (id !== loadRef.current) return
        const settle = Math.max(0, 180 - (Date.now() - started))
        window.setTimeout(() => setLoading(false), settle)
      })
  }, [symbol, range])

  const evaluate = useCallback(
    (next: Execution[]) => {
      if (bars.length === 0 || !cash || cash <= 0) return
      const id = ++evalRef.current
      api
        .replayBacktest({
          symbol,
          mode: 'manual',
          days: Number(range),
          initialCash: cash,
          executions: next,
        })
        .then((run) => {
          if (id !== evalRef.current) return
          setResult(run)
          setError('')
        })
        .catch((err) => {
          if (id !== evalRef.current) return
          setError(apiError(err))
        })
    },
    [bars.length, cash, range, symbol],
  )

  // Debounced so stepping never fires a request per key repeat.
  useEffect(() => {
    const timer = window.setTimeout(() => evaluate(executions), 140)
    return () => window.clearTimeout(timer)
  }, [evaluate, executions])

  const lastIndex = Math.max(0, bars.length - 1)

  // Auto-advance: the whole point of a replay is watching the bars arrive.
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      setCursor((prev) => Math.min(lastIndex, prev + 1))
    }, PLAY_MS)
    return () => window.clearInterval(timer)
  }, [playing, lastIndex])

  useEffect(() => {
    if (playing && cursor >= lastIndex) setPlaying(false)
  }, [playing, cursor, lastIndex])

  const cutoff = bars[cursor]?.time ?? 0
  const at = result?.decisions.filter((decision) => decision.time <= cutoff).at(-1)
  const held = at?.qtyAfter ?? 0
  const heldCash = at?.cashAfter ?? result?.initialCash ?? cash ?? 0
  const equity = result?.equityCurve[cursor]?.equity ?? heldCash
  const benchmark = result?.equityCurve[cursor]?.benchmark ?? heldCash
  const price = bars[cursor]?.close ?? 0
  const atEnd = bars.length > 0 && cursor >= lastIndex
  const started = result?.initialCash ?? cash ?? 0
  const pnl = equity - started
  const vsBenchmark = benchmark > 0 ? (equity / benchmark - 1) * 100 : 0
  const basis = useMemo(() => openBasis(result?.decisions ?? [], cutoff), [result, cutoff])

  const revealed = useMemo(() => bars.slice(0, cursor + 1), [bars, cursor])

  const markers = useMemo<SeriesMarker<Time>[]>(() => {
    if (!result) return []
    return result.decisions
      .filter((decision) => decision.time <= cutoff)
      .map(markerFor)
  }, [cutoff, result])

  // Display-only: what the current size would buy at the close. The engine
  // prices the actual fill, so this is never the number that gets booked.
  const preview = useMemo(() => {
    if (!sizeValue || sizeValue <= 0 || price <= 0) return null
    const qty =
      sizeMode === 'qty'
        ? sizeValue
        : sizeMode === 'notional'
          ? sizeValue / price
          : (equity * sizeValue) / 100 / price
    return { qty, notional: qty * price }
  }, [equity, price, sizeMode, sizeValue])

  function decide(intent: ExecutionIntent, side: TradeSide) {
    const bar = bars[cursor]
    if (!bar) return
    const size = sizeValue && sizeValue > 0 ? sizeValue : undefined
    setExecutions((prev) => [
      ...prev,
      {
        time: bar.time,
        side,
        intent,
        qty: sizeMode === 'qty' ? size : undefined,
        notional: sizeMode === 'notional' ? size : undefined,
        percent: sizeMode === 'percent' ? size : undefined,
      },
    ])
  }

  function closePosition() {
    decide('close', held > 0 ? 'sell' : 'buy')
  }

  function step(delta: number) {
    setPlaying(false)
    setCursor((prev) => Math.min(lastIndex, Math.max(0, prev + delta)))
  }

  function reset() {
    setPlaying(false)
    setExecutions([])
    setCursor(Math.min(WINDOW, lastIndex))
  }

  /** Take back the last decision; the engine re-prices the rest. */
  function undo() {
    setExecutions((prev) => prev.slice(0, -1))
  }

  function useAccountEquity() {
    if (accountEquity === null) return
    setCash(Math.floor(accountEquity))
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return
    const jump = event.shiftKey ? PAGE : 1
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      step(-jump)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      step(jump)
    } else if (event.key === 'Home') {
      event.preventDefault()
      step(-lastIndex)
    } else if (event.key === 'End') {
      event.preventDefault()
      step(lastIndex)
    } else if (event.key === ' ') {
      event.preventDefault()
      setPlaying((prev) => !prev)
    } else if (event.key === 'b' || event.key === 'B') {
      event.preventDefault()
      decide('open', 'buy')
    } else if (event.key === 's' || event.key === 'S') {
      event.preventDefault()
      decide('open', 'sell')
    } else if (event.key === 'c' || event.key === 'C') {
      event.preventDefault()
      if (held !== 0) closePosition()
    } else if (event.key === 'r' || event.key === 'R') {
      event.preventDefault()
      reset()
    } else if (event.key === 'Backspace' || ((event.ctrlKey || event.metaKey) && event.key === 'z')) {
      event.preventDefault()
      undo()
    }
  }

  const canDecide = Boolean(result) && !error && !loading && !atEnd
  const tone = pnl > 0 ? 'up' : pnl < 0 ? 'down' : 'flat'
  const pnlText = `${pnl > 0 ? '+' : pnl < 0 ? '−' : ''}${fmtMoney(Math.abs(pnl))}`

  return (
    <div className="replay" ref={paneRef} tabIndex={0} onKeyDown={onKeyDown}>
      <div className="replay__head">
        <SegmentedControl
          label="Range"
          size="sm"
          value={range}
          onChange={setRange}
          isDisabled={loading}
        >
          {RANGES.map((option) => (
            <SegmentedControlItem key={option.value} value={option.value} label={option.label} />
          ))}
        </SegmentedControl>
        <SegmentedControl
          label="View"
          size="sm"
          value={view}
          onChange={(value) => setView(value === 'equity' ? 'equity' : 'price')}
        >
          <SegmentedControlItem value="price" label="Price" />
          <SegmentedControlItem value="equity" label="Equity" />
        </SegmentedControl>
      </div>

      <NumberInput
        label="Starting cash"
        value={cash}
        onChange={setCash}
        min={1}
        step={1000}
        isDisabled={loading}
        units="$"
        width="100%"
      />

      <div className="replay__source">
        <span className="metrics__label">Alpaca</span>
        <span className="cell-num">
          {accountEquity === null ? '—' : fmtMoney(accountEquity, 0)}
        </span>
        <Button
          label="Use"
          variant="ghost"
          size="sm"
          onClick={useAccountEquity}
          isDisabled={accountEquity === null || loading}
        />
      </div>

      {view === 'price' ? (
        <PriceChart
          bars={revealed}
          resetKey={`${symbol}:${range}`}
          markers={markers}
          windowBars={WINDOW}
        />
      ) : (
        <div className="replay__equity">
          <EquityChart points={(result?.equityCurve ?? []).slice(0, cursor + 1)} />
        </div>
      )}

      <Slider
        label="Bar"
        isLabelHidden
        min={0}
        max={lastIndex}
        step={1}
        value={cursor}
        onChange={(value: number) => {
          setPlaying(false)
          setCursor(value)
        }}
        isDisabled={bars.length === 0}
        formatValue={() => (bars[cursor] ? barDate(bars[cursor].time) : '—')}
        valueDisplay="none"
      />

      <div className="replay__step">
        <span className="replay__date">{bars[cursor] ? barDate(bars[cursor].time) : '—'}</span>
        <span className="replay__asof">
          {bars.length > 0 ? `${cursor + 1}/${bars.length}` : '—'}
        </span>
      </div>

      <div className="replay__controls">
        <Button
          label="Back"
          variant="secondary"
          size="sm"
          width="100%"
          isDisabled={cursor === 0}
          onClick={() => step(-PAGE)}
        />
        <Button
          label={playing ? 'Pause' : 'Play'}
          variant={playing ? 'primary' : 'secondary'}
          size="sm"
          width="100%"
          isDisabled={atEnd && !playing}
          onClick={() => setPlaying((prev) => !prev)}
        />
        <Button
          label="Forward"
          variant="secondary"
          size="sm"
          width="100%"
          isDisabled={atEnd}
          onClick={() => step(PAGE)}
        />
      </div>

      <div className="replay__book">
        <Cell
          label="Position"
          value={held === 0 ? 'Flat' : `${fmtQty(held)} sh`}
          tone={held > 0 ? 'up' : held < 0 ? 'down' : 'flat'}
        />
        <Cell label="Avg entry" value={basis.avg > 0 ? fmtNum(basis.avg) : '—'} />
        <Cell label="P&L" value={pnlText} tone={tone} />
        <Cell label="Cash" value={fmtMoney(heldCash)} />
        <Cell label="Equity" value={fmtMoney(equity)} />
        <Cell
          label="vs bench"
          value={`${signed(vsBenchmark)}%`}
          tone={vsBenchmark > 0 ? 'up' : vsBenchmark < 0 ? 'down' : 'flat'}
        />
      </div>

      <SegmentedControl
        label="Size by"
        size="sm"
        layout="fill"
        value={sizeMode}
        onChange={(value) =>
          setSizeMode(value === 'notional' ? 'notional' : value === 'percent' ? 'percent' : 'qty')
        }
      >
        <SegmentedControlItem value="qty" label="Qty" />
        <SegmentedControlItem value="notional" label="Notional" />
        <SegmentedControlItem value="percent" label="Percent" />
      </SegmentedControl>

      <NumberInput
        label={SIZE_LABELS[sizeMode]}
        value={sizeValue}
        onChange={setSizeValue}
        min={0}
        max={sizeMode === 'percent' ? 100 : undefined}
        step={sizeMode === 'qty' ? 1 : sizeMode === 'notional' ? 500 : 5}
        placeholder={sizeMode === 'percent' ? '100' : 'All'}
        isDisabled={loading}
        units={SIZE_UNITS[sizeMode]}
        width="100%"
      />

      <div className="replay__preview">
        {preview
          ? `≈ ${fmtQty(preview.qty)} sh · ${fmtMoney(preview.notional, 0)}`
          : 'Size blank: all the cash allows'}
      </div>

      <div className="replay__actions">
        <Button
          label="Long"
          variant="primary"
          size="sm"
          width="100%"
          isDisabled={!canDecide}
          onClick={() => decide('open', 'buy')}
        />
        <Button
          label="Short"
          variant="secondary"
          size="sm"
          width="100%"
          isDisabled={!canDecide}
          onClick={() => decide('open', 'sell')}
        />
        <Button
          label="Close"
          variant="secondary"
          size="sm"
          width="100%"
          isDisabled={!canDecide || held === 0}
          onClick={closePosition}
        />
      </div>

      <div className="replay__foot">
        <span className="replay__hint">←→ step · ␣ play · B S C</span>
        <Button
          label="Undo"
          variant="secondary"
          size="sm"
          onClick={undo}
          isDisabled={executions.length === 0}
        />
        <Button
          label="Reset"
          variant="ghost"
          size="sm"
          onClick={reset}
          isDisabled={executions.length === 0}
        />
      </div>

      {error ? <div className="ticket__error">{error}</div> : null}

      {result && result.rejections.length > 0 ? (
        <div className="replay__rejections">
          {result.rejections.slice(-2).map((rejection, index) => (
            <div key={`${rejection.time}-${index}`}>
              {barDate(rejection.time)} {labelFor(rejection.side, 'open')} · {rejection.reason}
            </div>
          ))}
        </div>
      ) : null}

      {result && result.decisions.length > 0 ? (
        <div className="replay__decisions">
          {result.decisions
            .slice()
            .reverse()
            .slice(0, 4)
            .map((decision, index) => (
              <button
                type="button"
                className="replay__decision"
                key={`${decision.time}-${index}`}
                onClick={() => {
                  const target = bars.findIndex((bar) => bar.time === decision.time)
                  if (target >= 0) {
                    setPlaying(false)
                    setCursor(target)
                    paneRef.current?.focus()
                  }
                }}
              >
                <span>{barDate(decision.time)}</span>
                <span
                  className={
                    decision.intent === 'close'
                      ? 'flat'
                      : decision.side === 'buy'
                        ? 'up'
                        : 'down'
                  }
                >
                  {labelFor(decision.side, decision.intent)}
                </span>
                <span className="cell-num">{fmtQty(decision.qty)}</span>
                <span
                  className={`cell-num ${
                    decision.pnl == null ? 'flat' : decision.pnl > 0 ? 'up' : 'down'
                  }`}
                >
                  {decision.pnl == null ? '' : fmtMoney(decision.pnl)}
                </span>
              </button>
            ))}
        </div>
      ) : null}

      {result && atEnd ? (
        <MetricsGrid metrics={result.metrics} finalEquity={result.finalEquity} title="Score" />
      ) : (
        <div className="backtest__empty">Replay to the last bar for a score</div>
      )}
    </div>
  )
}

/** The word the desk prints for a decision, never a sentence. */
function labelFor(side: TradeSide, intent: ExecutionIntent): string {
  if (intent === 'close') return side === 'sell' ? 'Sell' : 'Cover'
  return side === 'buy' ? 'Long' : 'Short'
}

/** One marker per decision; exits are grey so entries keep the colour. */
function markerFor(decision: Decision): SeriesMarker<Time> {
  const up = decision.side === 'buy'
  const exit = decision.intent === 'close'
  return {
    time: decision.time as Time,
    position: up ? 'belowBar' : 'aboveBar',
    shape: up ? 'arrowUp' : 'arrowDown',
    color: exit ? EXIT_COLOR : up ? '#22c55e' : '#ef4444',
    text: exit ? 'x' : up ? 'L' : 'S',
  }
}

/**
 * Average entry of the lot open at `cutoff`, folded from the engine's own
 * decisions. A partial close scales the basis down, so the average survives it.
 * Display only: the position size comes from `qtyAfter`.
 */
function openBasis(decisions: Decision[], cutoff: number): { qty: number; avg: number } {
  let qty = 0
  let basis = 0
  for (const decision of decisions) {
    if (decision.time > cutoff) break
    const move = decision.side === 'buy' ? decision.qty : -decision.qty
    if (decision.intent === 'open') {
      qty += move
      basis += decision.price * decision.qty
      continue
    }
    const remaining = qty + move
    basis = qty === 0 ? 0 : basis * (remaining / qty)
    qty = remaining
  }
  return { qty, avg: qty === 0 ? 0 : basis / Math.abs(qty) }
}

function Cell({ label, value, tone = 'flat' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="replay__cell">
      <span className="metrics__label">{label}</span>
      <span className={`cell-num ${tone}`}>{value}</span>
    </div>
  )
}

function barDate(time: number): string {
  return new Date(time * 1000).toLocaleDateString('en-US', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
  })
}
