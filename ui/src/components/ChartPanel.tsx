/**
 * Chart pane: symbol picker, last price, range selector, quote strip and the
 * candlestick chart itself.
 */

import { Button } from '@astryxdesign/core/Button'
import { SegmentedControl } from '@astryxdesign/core/SegmentedControl'
import { SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'

import { useEffect, useState } from 'react'

import { api, fmtNum, isCrypto, signed } from '../api'
import type { Bar, Quote } from '../api'
import { ChartLegend, PriceChart } from './PriceChart'
import type { AlertLine } from './PriceChart'
import { SymbolPicker } from './SymbolPicker'
import { TechnicalsStrip } from './TechnicalsStrip'
import { TvPane } from './TvPane'
import type { TvPrefs } from '../tv/prefs'

/** The five ranges the terminal has always offered. */
export const RANGES = [
  { id: '1D', label: '1D', timeframe: '1Min', days: 1 },
  { id: '1M', label: '1M', timeframe: '1Hour', days: 30 },
  { id: '6M', label: '6M', timeframe: '1Day', days: 180 },
  { id: '1Y', label: '1Y', timeframe: '1Day', days: 365 },
  { id: '5Y', label: '5Y', timeframe: '1Day', days: 1825 },
] as const

export type RangeId = (typeof RANGES)[number]['id']
export type ChartEngine = 'lwc' | 'tv'

/** Our range → the interval a TradingView widget starts on. */
const TV_INTERVAL: Record<RangeId, string> = {
  '1D': '5',
  '1M': '60',
  '6M': 'D',
  '1Y': 'D',
  '5Y': 'W',
}

interface ChartPanelProps {
  symbol: string
  range: RangeId
  bars: Bar[]
  quote: Quote | null
  price: number | null
  resetKey: string
  loading: boolean
  error: string | null
  isLive: boolean
  chartEngine: ChartEngine
  tvPrefs: TvPrefs
  onSymbolChange: (symbol: string) => void
  onRangeChange: (range: RangeId) => void
  onChartEngineChange: (engine: ChartEngine) => void
  onTvPrefsChange: (prefs: TvPrefs) => void
  onOpenExternal: (url: string) => void
}

export function ChartPanel({
  symbol,
  range,
  bars,
  quote,
  price,
  resetKey,
  loading,
  error,
  isLive,
  chartEngine,
  tvPrefs,
  onSymbolChange,
  onRangeChange,
  onChartEngineChange,
  onTvPrefsChange,
  onOpenExternal,
}: ChartPanelProps) {
  const [hovered, setHovered] = useState<Bar | null>(null)
  const [showMa, setShowMa] = useState(false)
  const [alertLines, setAlertLines] = useState<AlertLine[]>([])
  const crypto = isCrypto(symbol)

  // The chart draws this symbol's thresholds. Alerts live in the local database,
  // so a short poll keeps a newly added or fired alert in sync without a request.
  useEffect(() => {
    let cancelled = false
    const load = () => {
      api
        .listAlerts()
        .then((list) => {
          if (cancelled) return
          setAlertLines(
            list
              .filter((alert) => alert.symbol === symbol)
              .map((alert) => ({
                price: alert.price,
                direction: alert.direction,
                fired: alert.triggeredAt != null,
              })),
          )
        })
        .catch(() => undefined)
    }
    void load()
    const timer = window.setInterval(load, 10_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [symbol])

  const { change, pct } = rangeChange(bars, price)

  return (
    <>
      <div className="chart-head">
        <div className="chart-head__symbol">
          <SymbolPicker value={symbol} onChange={onSymbolChange} />
        </div>

        <div className="chart-head__price">
          <div className="chart-head__last">{price !== null ? fmtNum(price) : '—'}</div>
          {change !== null && pct !== null ? (
            <>
              <span className={`cell-num ${change > 0 ? 'up' : change < 0 ? 'down' : 'flat'}`}>
                {signed(change)} ({signed(pct)}%)
              </span>
              <span className="chart-head__period">{range}</span>
            </>
          ) : null}
        </div>

        <div className="chart-head__ranges">
          {chartEngine === 'lwc' ? (
            <Button
              label="MA"
              variant={showMa ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setShowMa((value) => !value)}
            />
          ) : null}
          <SegmentedControl
            value={chartEngine}
            onChange={(value) => onChartEngineChange(value as ChartEngine)}
            label="Chart engine"
            size="sm"
          >
            <SegmentedControlItem value="lwc" label="Chart" />
            <SegmentedControlItem value="tv" label="TV" />
          </SegmentedControl>
          <SegmentedControl
            value={range}
            onChange={(value) => onRangeChange(value as RangeId)}
            label="Chart range"
            size="sm"
          >
            {RANGES.map((entry) => (
              <SegmentedControlItem key={entry.id} value={entry.id} label={entry.label} />
            ))}
          </SegmentedControl>
        </div>
      </div>

      <div className="quote-strip">
        <span className="quote-strip__pair quote-strip__pair--bid">
          bid <b>{quote && quote.bid > 0 ? fmtNum(quote.bid) : '—'}</b>
        </span>
        <span className="quote-strip__pair quote-strip__pair--ask">
          ask <b>{quote && quote.ask > 0 ? fmtNum(quote.ask) : '—'}</b>
        </span>
        <span className="quote-strip__pair">
          mid <b>{quote && quote.mid > 0 ? fmtNum(quote.mid) : '—'}</b>
        </span>
        <span className="quote-strip__pair" title="Bid-ask spread in basis points">
          spr <b>{quote && quote.spreadBps > 0 ? fmtNum(quote.spreadBps, 1) : '—'}</b>
        </span>
        <span
          className="quote-strip__feed"
          title={crypto ? 'Crypto trades 24/7.' : 'IEX realtime. SIP needs Algo Trader Plus.'}
        >
          <b>{crypto ? 'crypto' : 'IEX'}</b>
          {isLive ? (
            <span className="quote-strip__live">
              <i aria-hidden="true" />
              live
            </span>
          ) : null}
        </span>
        <span className="quote-strip__time" title={crypto ? 'Local time' : 'New York time'}>
          {quote?.time
            ? `${
                crypto
                  ? new Date(quote.time).toLocaleTimeString('en-US', { hour12: false })
                  : new Date(quote.time).toLocaleTimeString('en-US', {
                      timeZone: 'America/New_York',
                      hour12: false,
                    })
              }${crypto ? '' : ' ET'}`
            : ''}
        </span>
      </div>

      <div className="chart-body">
        {chartEngine === 'tv' ? (
          <TvPane
            symbol={symbol}
            interval={TV_INTERVAL[range]}
            prefs={tvPrefs}
            onPrefsChange={onTvPrefsChange}
            onSymbolChange={onSymbolChange}
            onOpenExternal={onOpenExternal}
          />
        ) : (
          <>
            <PriceChart
              bars={bars}
              resetKey={resetKey}
              onHover={setHovered}
              showMa={showMa}
              alertLines={alertLines}
            />
            <ChartLegend bar={hovered} symbol={symbol} />
            {loading || error || bars.length === 0 ? (
              <div className="chart-overlay">
                {loading ? `Loading ${symbol}…` : error ? error : `No bars for ${symbol}`}
              </div>
            ) : null}
          </>
        )}
      </div>

      <TechnicalsStrip symbol={symbol} refreshKey={resetKey} />
    </>
  )
}

/** Exported for the header's price readout, which needs the same maths. */
export function rangeChange(
  bars: Bar[],
  price?: number | null,
): { change: number | null; pct: number | null } {
  if (bars.length < 2) return { change: null, pct: null }
  const first = bars[0].close
  // The live quote can move the header before the last daily candle closes.
  const last = price ?? bars[bars.length - 1].close
  if (first === 0) return { change: null, pct: null }
  const change = last - first
  return { change, pct: (change / first) * 100 }
}
