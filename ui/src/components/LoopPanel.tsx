/**
 * The loop pane: arm a supervised tick, watch what it decided, stop it.
 *
 * The pane never trades by itself — it edits a config, starts it, and renders
 * the journal the engine writes. Every number shown here comes from Rust.
 *
 * Safety is visible, not implied:
 * - `Dry run` is the default and is the only option on a live account.
 * - The stop button is always available, in the same place, armed or not.
 * - A halt (daily loss, repeated errors) is a line of text with the reason, not
 *   a silent stop.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Selector } from '@astryxdesign/core/Selector'

import { api, apiError, fmtMoney, signed } from '../api'
import type { LoopConfig, LoopDecision, LoopStatus, StrategyId } from '../api'

const POLL_MS = 2_000

const INTERVALS = [
  { value: '30', label: '30 s' },
  { value: '60', label: '1 min' },
  { value: '300', label: '5 min' },
  { value: '900', label: '15 min' },
]

const DEFAULT_CONFIG: LoopConfig = {
  intervalSecs: 60,
  fast: 20,
  slow: 50,
  notional: 1_000,
  maxPositions: 4,
  maxDailyLossPct: 3,
  dryRun: true,
  symbols: [],
  strategy: 'sma',
  atrSizing: false,
  atrMult: 2,
  riskPct: 1,
}

const STRATEGIES: { value: StrategyId; label: string }[] = [
  { value: 'sma', label: 'SMA cross' },
  { value: 'macd', label: 'MACD' },
  { value: 'rsi', label: 'RSI reversion' },
  { value: 'bollinger', label: 'Bollinger' },
  { value: 'donchian', label: 'Donchian' },
]

interface LoopPanelProps {
  connected: boolean
  paper: boolean
  /** Only poll while the pane is visible; a hidden tab costs nothing. */
  active: boolean
  onNeedSymbols: () => void
}

export function LoopPanel({ connected, paper, active, onNeedSymbols }: LoopPanelProps) {
  const [status, setStatus] = useState<LoopStatus | null>(null)
  const [log, setLog] = useState<LoopDecision[]>([])
  const [config, setConfig] = useState<LoopConfig>(DEFAULT_CONFIG)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const startedRef = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const next = await api.loopStatus()
      setStatus(next)
      if (!next.running) {
        setLog(await api.loopLog(12))
      }
      if (!startedRef.current) {
        setConfig(next.config)
        startedRef.current = true
      }
    } catch (err) {
      setError(apiError(err))
    }
  }, [])

  useEffect(() => {
    if (!active) return
    void refresh()
    const timer = window.setInterval(() => {
      if (document.hidden) return
      void refresh()
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [active, refresh])

  async function start() {
    setBusy(true)
    setError('')
    try {
      const next = await api.loopStart(config)
      setStatus(next)
      setConfig(next.config)
    } catch (err) {
      setError(apiError(err))
    } finally {
      setBusy(false)
    }
  }

  async function stop() {
    setBusy(true)
    try {
      setStatus(await api.loopStop())
    } catch (err) {
      setError(apiError(err))
    } finally {
      setBusy(false)
    }
  }

  const running = status?.running === true
  const halted = status?.halted ?? null
  const decisions = running ? (status?.decisions ?? []) : log
  const armed = status?.armed === true
  const state = running ? (armed ? 'Paper' : 'Dry run') : halted ? 'Halted' : 'Idle'
  const tone = running ? (armed ? 'live' : 'idle') : halted ? 'down' : 'flat'

  return (
    <div className="loop">
      <div className="loop__head">
        <span className="backtest__symbol">Loop</span>
        <span className={`loop__state loop__state--${tone}`}>
          <i aria-hidden="true" />
          {state}
        </span>
      </div>

      {!connected ? (
        <div className="backtest__empty">Connect to run the loop</div>
      ) : null}

      {halted ? <div className="loop__halt">{halted}</div> : null}

      <div className="loop__stats">
        <Cell label="Ticks" value={String(status?.ticks ?? 0)} />
        <Cell
          label="Next"
          value={running ? `${status?.nextTickInSecs ?? 0}s` : '—'}
        />
        <Cell
          label="Day"
          value={
            status?.dayPlPct == null ? '—' : `${signed(status.dayPlPct)}%`
          }
          tone={
            (status?.dayPlPct ?? 0) > 0 ? 'up' : (status?.dayPlPct ?? 0) < 0 ? 'down' : 'flat'
          }
        />
        <Cell label="Equity" value={status?.equity ? fmtMoney(status.equity) : '—'} />
      </div>

      <div className="backtest__strategy">
        <Selector
          label="Strategy"
          options={STRATEGIES}
          value={config.strategy}
          onChange={(value) =>
            setConfig((prev) => ({ ...prev, strategy: value as StrategyId }))
          }
          isDisabled={running || busy}
        />
        <Selector
          label="Interval"
          options={INTERVALS}
          value={String(config.intervalSecs)}
          onChange={(value) =>
            setConfig((prev) => ({ ...prev, intervalSecs: Number(value) }))
          }
          isDisabled={running || busy}
        />
      </div>

      <SegmentedControl
        label="Size"
        value={config.atrSizing ? 'atr' : 'flat'}
        onChange={(value) =>
          setConfig((prev) => ({ ...prev, atrSizing: value === 'atr' }))
        }
        isDisabled={running || busy}
      >
        <SegmentedControlItem value="flat" label="Notional" />
        <SegmentedControlItem value="atr" label="ATR risk" />
      </SegmentedControl>

      <div className="ticket__row">
        {config.atrSizing ? (
          <>
            <NumberInput
              label="Risk %"
              labelTooltip="Of equity, lost at the stop"
              value={config.riskPct}
              onChange={(value) => setConfig((prev) => ({ ...prev, riskPct: value ?? 1 }))}
              min={0.1}
              step={0.1}
              isDisabled={running || busy}
            />
            <NumberInput
              label="ATR ×"
              value={config.atrMult}
              onChange={(value) => setConfig((prev) => ({ ...prev, atrMult: value ?? 2 }))}
              min={0.5}
              step={0.5}
              isDisabled={running || busy}
            />
          </>
        ) : (
          <NumberInput
            label="Notional"
            value={config.notional}
            onChange={(value) => setConfig((prev) => ({ ...prev, notional: value ?? 0 }))}
            min={10}
            step={100}
            units="$"
            isDisabled={running || busy}
          />
        )}
        <NumberInput
          label="Max positions"
          value={config.maxPositions}
          onChange={(value) =>
            setConfig((prev) => ({ ...prev, maxPositions: Math.round(value ?? 1) }))
          }
          min={1}
          step={1}
          isDisabled={running || busy}
        />
      </div>

      <div className="ticket__row">
        <NumberInput
          label="Daily loss %"
          labelTooltip="Halts the loop for the day"
          value={config.maxDailyLossPct}
          onChange={(value) =>
            setConfig((prev) => ({ ...prev, maxDailyLossPct: value ?? 1 }))
          }
          min={0.5}
          step={0.5}
          isDisabled={running || busy}
        />
        <NumberInput
          label="Fast SMA"
          value={config.fast}
          onChange={(value) => setConfig((prev) => ({ ...prev, fast: Math.round(value ?? 2) }))}
          min={2}
          step={1}
          isDisabled={running || busy}
        />
      </div>

      <SegmentedControl
        label="Mode"
        value={config.dryRun ? 'dry' : 'paper'}
        onChange={(value) =>
          setConfig((prev) => ({ ...prev, dryRun: value === 'dry' }))
        }
        isDisabled={running || busy || !paper}
      >
        <SegmentedControlItem value="dry" label="Dry run" />
        <SegmentedControlItem value="paper" label="Paper" />
      </SegmentedControl>

      {!paper && connected ? (
        <div className="loop__note">Live account: signal only</div>
      ) : null}

      <div className="loop__actions">
        {running ? (
          <Button
            label="Stop"
            variant="destructive"
            width="100%"
            onClick={stop}
            isLoading={busy}
          />
        ) : (
          <Button
            label="Start"
            variant="primary"
            width="100%"
            onClick={start}
            isLoading={busy}
            isDisabled={!connected || busy}
          />
        )}
      </div>

      <div className="loop__hint">
        {config.dryRun ? 'Proposes only · never sends' : 'Sends paper orders'} ·{' '}
        {config.atrSizing ? 'ATR risk sizing' : 'Flat notional'} · watchlist
      </div>

      {error ? <div className="ticket__error">{error}</div> : null}

      {decisions.length === 0 ? (
        <div className="backtest__empty">
          <span>No decisions yet</span>
          <Button
            label="Add symbols"
            variant="secondary"
            size="sm"
            onClick={onNeedSymbols}
          />
        </div>
      ) : (
        <div className="loop__log">
          {decisions.map((decision, index) => (
            <div className="loop__row" key={`${decision.at}-${decision.symbol}-${index}`}>
              <span className="loop__time">{stamp(decision.at)}</span>
              <span className="loop__symbol">{decision.symbol}</span>
              <span className={`loop__action loop__action--${decision.action}`}>
                {decision.action}
              </span>
              <span className="loop__reason">{decision.reason}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Cell({ label, value, tone = 'flat' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="loop__cell">
      <span className="metrics__label">{label}</span>
      <span className={`cell-num ${tone}`}>{value}</span>
    </div>
  )
}

function stamp(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return '—'
  return at.toLocaleTimeString('en-US', { hour12: false })
}
