/**
 * Manual replay: the user is the signal.
 *
 * The pane owns the cursor and the decision list; Rust owns every number. Each
 * decision is sent to `replay_backtest`, which prices it at that bar's close and
 * returns snapshots for every bar. Rewinding therefore never recomputes anything
 * — it just reads the curve at an earlier index.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Slider } from '@astryxdesign/core/Slider'
import type { SeriesMarker, Time } from 'lightweight-charts'

import { api, apiError, fmtMoney, fmtNum, fmtQty, signed } from '../api'
import type { BacktestResult, Bar, Execution } from '../api'
import { EquityChart } from './EquityChart'
import { MetricsGrid } from './MetricsGrid'
import { PriceChart } from './PriceChart'

const RANGES = [
  { value: '365', label: '1Y' },
  { value: '730', label: '2Y' },
  { value: '1825', label: '5Y' },
]

const PAGE = 20

export function ReplayPanel({ symbol }: { symbol: string }) {
  const [range, setRange] = useState('365')
  const [cash, setCash] = useState<number | null>(10_000)
  const [size, setSize] = useState<number | null>(null)
  const [bars, setBars] = useState<Bar[]>([])
  const [cursor, setCursor] = useState(0)
  const [executions, setExecutions] = useState<Execution[]>([])
  const [result, setResult] = useState<BacktestResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [view, setView] = useState<'price' | 'equity'>('price')
  const paneRef = useRef<HTMLDivElement | null>(null)
  const loadRef = useRef(0)
  const evalRef = useRef(0)

  // A different symbol or range is a different study: drop the decisions.
  useEffect(() => {
    setExecutions([])
    setResult(null)
    setError('')
  }, [symbol, range])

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
        setCursor(Math.min(60, Math.max(0, series.bars.length - 1)))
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
  const at = result?.decisions.filter((d) => d.time <= (bars[cursor]?.time ?? 0)).at(-1)
  const heldQty = at?.qtyAfter ?? 0
  const heldCash = at?.cashAfter ?? result?.initialCash ?? cash ?? 0
  const equity = result?.equityCurve[cursor]?.equity ?? heldCash
  const benchmark = result?.equityCurve[cursor]?.benchmark ?? heldCash
  const price = bars[cursor]?.close ?? 0
  const atEnd = bars.length > 0 && cursor >= lastIndex
  const vsBenchmark = benchmark > 0 ? (equity / benchmark - 1) * 100 : 0
  const canRun = Boolean(result) && !error

  const revealed = useMemo(
    () => bars.slice(0, cursor + 1),
    [bars, cursor],
  )

  const markers = useMemo<SeriesMarker<Time>[]>(() => {
    if (!result) return []
    const cutoff = bars[cursor]?.time ?? 0
    return result.decisions
      .filter((decision) => decision.time <= cutoff)
      .map((decision) => ({
        time: decision.time as Time,
        position: decision.side === 'buy' ? ('belowBar' as const) : ('aboveBar' as const),
        shape: decision.side === 'buy' ? ('arrowUp' as const) : ('arrowDown' as const),
        color: decision.side === 'buy' ? '#22c55e' : '#ef4444',
        text: decision.side === 'buy' ? 'B' : 'S',
      }))
  }, [bars, cursor, result])

  function decide(side: 'buy' | 'sell') {
    const bar = bars[cursor]
    if (!bar) return
    setExecutions((prev) => [
      ...prev,
      { time: bar.time, side, qty: size && size > 0 ? size : undefined },
    ])
  }

  function step(delta: number) {
    setCursor((prev) => Math.min(lastIndex, Math.max(0, prev + delta)))
  }

  function reset() {
    setExecutions([])
    setCursor(Math.min(60, lastIndex))
  }

  /** Take back the last decision; the engine re-prices the rest. */
  function undo() {
    setExecutions((prev) => prev.slice(0, -1))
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
    } else if (event.key === 'b' || event.key === 'B') {
      event.preventDefault()
      decide('buy')
    } else if (event.key === 's' || event.key === 'S') {
      event.preventDefault()
      decide('sell')
    } else if (event.key === 'r' || event.key === 'R') {
      event.preventDefault()
      reset()
    } else if (event.key === 'Backspace' || ((event.ctrlKey || event.metaKey) && event.key === 'z')) {
      event.preventDefault()
      undo()
    }
  }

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

      {view === 'price' ? (
        <PriceChart bars={revealed} resetKey={`${symbol}:${range}`} markers={markers} />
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
        onChange={setCursor}
        isDisabled={bars.length === 0}
        formatValue={() => (bars[cursor] ? barDate(bars[cursor].time) : '—')}
        valueDisplay="none"
      />

      <div className="replay__controls">
        <Button
          label="Back"
          variant="secondary"
          size="sm"
          isDisabled={cursor === 0}
          onClick={() => step(-PAGE)}
        />
        <Button
          label="Forward"
          variant="secondary"
          size="sm"
          isDisabled={cursor === lastIndex}
          onClick={() => step(PAGE)}
        />
        <span className="replay__date">{bars[cursor] ? barDate(bars[cursor].time) : '—'}</span>
        <span className="replay__asof">
          {bars.length > 0 ? `${cursor + 1}/${bars.length}` : '—'}
        </span>
      </div>

      <div className="replay__book">
        <Cell label="Position" value={heldQty > 0 ? `${fmtQty(heldQty)} @ ${fmtNum(price)}` : 'Flat'} />
        <Cell label="Cash" value={fmtMoney(heldCash)} />
        <Cell label="Equity" value={fmtMoney(equity)} />
        <Cell
          label="vs bench"
          value={`${signed(vsBenchmark)}%`}
          tone={vsBenchmark > 0 ? 'up' : vsBenchmark < 0 ? 'down' : 'flat'}
        />
      </div>

      <NumberInput
        label="Qty"
        value={size}
        onChange={setSize}
        min={0}
        step={1}
        placeholder="All"
        isDisabled={loading}
        width="100%"
      />

      <div className="replay__actions">
        <Button
          label="Buy"
          variant="primary"
          width="100%"
          isDisabled={!canRun || atEnd || heldCash < price}
          onClick={() => decide('buy')}
        />
        <Button
          label="Sell"
          variant="secondary"
          width="100%"
          isDisabled={!canRun || heldQty <= 0}
          onClick={() => decide('sell')}
        />
      </div>

      <div className="replay__hint">At close · ← → step · B buy · S sell · ⌫ undo</div>

      {error ? <div className="ticket__error">{error}</div> : null}

      {result && result.rejections.length > 0 ? (
        <div className="replay__rejections">
          {result.rejections.slice(-2).map((rejection, index) => (
            <div key={`${rejection.time}-${index}`}>
              {barDate(rejection.time)} {rejection.side} · {rejection.reason}
            </div>
          ))}
        </div>
      ) : null}

      {result && result.decisions.length > 0 ? (
        <div className="replay__decisions">
          {result.decisions
            .slice()
            .reverse()
            .slice(0, 6)
            .map((decision, index) => (
              <button
                type="button"
                className="replay__decision"
                key={`${decision.time}-${index}`}
                onClick={() => {
                  const target = bars.findIndex((bar) => bar.time === decision.time)
                  if (target >= 0) {
                    setCursor(target)
                    paneRef.current?.focus()
                  }
                }}
              >
                <span>{barDate(decision.time)}</span>
                <span className={decision.side === 'buy' ? 'up' : 'down'}>
                  {decision.side === 'buy' ? 'Buy' : 'Sell'} {fmtQty(decision.qty)}
                </span>
                <span className="cell-num">{fmtNum(decision.price)}</span>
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
        <div className="backtest__empty">
          {atEnd ? 'No decisions' : 'Replay to the last bar for a score'}
        </div>
      )}

      <div className="replay__undo">
        <Button
          label="Undo"
          variant="secondary"
          size="sm"
          width="100%"
          onClick={undo}
          isDisabled={executions.length === 0}
        />
        <Button
          label="Reset"
          variant="ghost"
          size="sm"
          width="100%"
          onClick={reset}
          isDisabled={executions.length === 0}
        />
      </div>
    </div>
  )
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
