/**
 * Lightweight Charts wrapper.
 *
 * The library is canvas-based and framework-agnostic, so this component owns
 * exactly one job: create the chart once, keep it sized to its container, and
 * push new bars in. Lightweight Charts has no React binding of its own, which
 * is why the lifecycle lives here rather than in a dependency.
 */

import { useEffect, useRef } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  createSeriesMarkers,
  LineStyle,
  type AutoscaleInfo,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineData,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'

import type { Bar } from '../api'
import { fmtNum } from '../api'

/** One alert threshold drawn on the price pane. */
export interface AlertLine {
  price: number
  direction: 'above' | 'below'
  fired: boolean
}

interface PriceChartProps {
  bars: Bar[]
  /** Changes only on a symbol or range load, never on a live tick. */
  resetKey: string
  onHover?: (bar: Bar | null) => void
  /** Buy/sell pins, used by the manual replay. Sorted by time by the caller. */
  markers?: SeriesMarker<Time>[]
  /**
   * Keep only the last N bars on screen. The manual replay passes a window so a
   * step rolls one candle in from the right instead of drifting the viewport.
   */
  windowBars?: number
  /** Overlay SMA 20 and SMA 50 on the price pane. */
  showMa?: boolean
  /** Alert thresholds for the current symbol, drawn as dashed price lines. */
  alertLines?: AlertLine[]
}

const UP = '#22c55e'
const DOWN = '#ef4444'
const GRID = 'rgba(255, 255, 255, 0.05)'
const AXIS_TEXT = '#8b93a3'
const MA_FAST = '#e0b34a'
const MA_SLOW = '#7aa2f7'
const ALERT_FIRED = 'rgba(139, 147, 163, 0.6)'

/** A simple moving average for a display overlay; the engine never reads it. */
function smaSeries(bars: Bar[], window: number): LineData<Time>[] {
  const out: LineData<Time>[] = []
  if (window < 1) return out
  let sum = 0
  for (let index = 0; index < bars.length; index += 1) {
    sum += bars[index].close
    if (index >= window) sum -= bars[index - window].close
    if (index >= window - 1) {
      out.push({ time: bars[index].time as UTCTimestamp, value: sum / window })
    }
  }
  return out
}

/**
 * Volume histogram: a separate pane below the price, tinted by candle colour.
 * A new array is built each time because the plugin mutates the colour field.
 */
function volumeData(bars: Bar[]): { time: UTCTimestamp; value: number; color: string }[] {
  return bars.map((bar) => ({
    time: bar.time as UTCTimestamp,
    value: bar.volume,
    color: bar.close >= bar.open ? 'rgba(34, 197, 94, 0.32)' : 'rgba(239, 68, 68, 0.32)',
  }))
}

function candleData(bars: Bar[]): CandlestickData<Time>[] {
  return bars.map((bar) => ({
    time: bar.time as UTCTimestamp,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
  }))
}

export function PriceChart({
  bars,
  resetKey,
  onHover,
  markers,
  showMa = false,
  alertLines,
  windowBars,
}: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const maFastRef = useRef<ISeriesApi<'Line'> | null>(null)
  const maSlowRef = useRef<ISeriesApi<'Line'> | null>(null)
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const priceLinesRef = useRef<IPriceLine[]>([])
  const alertLinesRef = useRef<AlertLine[]>([])
  const barsRef = useRef<Bar[]>([])
  const resetRef = useRef('')
  const hoverRef = useRef<PriceChartProps['onHover']>(onHover)

  // Keep the callback fresh without tearing the chart down every render.
  useEffect(() => {
    hoverRef.current = onHover
  }, [onHover])

  // Create the chart once; the dependency list is intentionally empty.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: AXIS_TEXT,
        fontFamily: 'ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: GRID },
        horzLines: { color: GRID },
      },
      rightPriceScale: {
        // The visible bars always decide the price range. A symbol switch must
        // never leave the axis on the previous ticker's 600–900 band.
        autoScale: true,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        scaleMargins: { top: 0.08, bottom: 0.06 },
      },
      timeScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        rightOffset: 4,
        fixLeftEdge: true,
        lockVisibleTimeRangeOnResize: true,
        shiftVisibleRangeOnNewBar: true,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(139, 147, 163, 0.5)',
          labelBackgroundColor: '#232935',
        },
        horzLine: {
          color: 'rgba(139, 147, 163, 0.5)',
          labelBackgroundColor: '#232935',
        },
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        // Dragging the price axis detaches it from autoscale. That is the one
        // gesture that can strand the viewport away from the traded price.
        axisPressedMouseMove: { time: true, price: false },
        axisDoubleClickReset: true,
      },
    })

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      borderUpColor: UP,
      borderDownColor: DOWN,
      wickUpColor: UP,
      wickDownColor: DOWN,
      priceLineVisible: false,
      lastValueVisible: true,
      // An alert threshold can sit outside the bar range; without this the line
      // would be pinned to the top or bottom edge and effectively invisible.
      autoscaleInfoProvider: (base: () => AutoscaleInfo | null) => {
        const info = base()
        const prices = alertLinesRef.current
          .map((alert) => alert.price)
          .filter((price) => Number.isFinite(price))
        if (!info || prices.length === 0) return info
        const range = info.priceRange
        const minValue = Math.min(range?.minValue ?? prices[0], ...prices)
        const maxValue = Math.max(range?.maxValue ?? prices[0], ...prices)
        return {
          ...info,
          priceRange: { minValue, maxValue },
        }
      },
    })

    // Moving-average overlays on the price pane; hidden until toggled.
    const maFast = chart.addSeries(LineSeries, {
      color: MA_FAST,
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      visible: false,
    })
    const maSlow = chart.addSeries(LineSeries, {
      color: MA_SLOW,
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      visible: false,
    })

    // Volume goes in its own thin pane. Its height is a stretch factor, so
    // autoSize resets it whenever the window changes; re-apply it after every
    // resize instead of only once at mount.
    const volume = chart.addSeries(
      HistogramSeries,
      {
        priceFormat: { type: 'volume' },
        priceLineVisible: false,
        lastValueVisible: false,
      },
      1,
    )
    const resetPriceScale = () => {
      chart.priceScale('right').applyOptions({ autoScale: true })
    }

    const fitResize = () => {
      const pane = chart.panes()[1]
      if (pane && pane.getHeight() !== 72) pane.setHeight(72)
      // fitContent ran once at data load, possibly before the pane had its final
      // width; re-fit after a resize or the series ends mid-chart.
      resetPriceScale()
      if (barsRef.current.length > 0) chart.timeScale().fitContent()
    }

    // Double-clicking the chart body restores the full range and autoscale,
    // which is the quickest escape from any pan or zoom. The price-axis
    // double-click is handled by the library itself.
    const resetView = () => {
      resetPriceScale()
      chart.timeScale().fitContent()
    }
    container.addEventListener('dblclick', resetView)
    const volumeFrame = requestAnimationFrame(fitResize)
    let resizeFrame = 0
    const sizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(resizeFrame)
      resizeFrame = requestAnimationFrame(fitResize)
    })
    sizeObserver.observe(container)

    chart.subscribeCrosshairMove((param: MouseEventParams<Time>) => {
      const handler = hoverRef.current
      if (!handler) return
      if (param.time === undefined || !param.point) {
        handler(null)
        return
      }
      const time = param.time as number
      handler(barsRef.current.find((bar) => bar.time === time) ?? null)
    })

    chartRef.current = chart
    candleRef.current = candles
    volumeRef.current = volume
    maFastRef.current = maFast
    maSlowRef.current = maSlow
    markersRef.current = createSeriesMarkers(candles, [])

    return () => {
      sizeObserver.disconnect()
      container.removeEventListener('dblclick', resetView)
      cancelAnimationFrame(volumeFrame)
      cancelAnimationFrame(resizeFrame)
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      volumeRef.current = null
      maFastRef.current = null
      maSlowRef.current = null
      markersRef.current = null
    }
  }, [])

  // Push data whenever the series changes. Fit only when the symbol/range key
  // changes, so a live tick or a new live minute never drags the view.
  useEffect(() => {
    barsRef.current = bars

    const candles = candleRef.current
    const volume = volumeRef.current
    const chart = chartRef.current
    if (!candles || !volume || !chart) return

    candles.setData(candleData(bars))
    volume.setData(volumeData(bars))

    if (bars.length === 0) {
      resetRef.current = ''
      return
    }

    // Re-arm autoscale on every data update. A live tick then keeps the axis
    // on the current price even if a manual price-axis zoom was attempted.
    chart.priceScale('right').applyOptions({ autoScale: true })

    if (resetKey !== resetRef.current) {
      resetRef.current = resetKey
      chart.timeScale().fitContent()
    }

    // A replay pins a fixed window to the right edge, so every step visibly
    // advances one candle and rewinding pulls it back.
    if (windowBars && windowBars > 0) {
      const from = bars.length - windowBars
      chart.timeScale().setVisibleLogicalRange({ from, to: bars.length + 1 })
    }
  }, [bars, resetKey, windowBars])

  // Markers are pushed separately: they change per decision, never per render.
  useEffect(() => {
    markersRef.current?.setMarkers(markers ?? [])
  }, [markers])

  // Moving averages are a display overlay recomputed on each data change.
  useEffect(() => {
    const maFast = maFastRef.current
    const maSlow = maSlowRef.current
    if (!maFast || !maSlow) return
    maFast.applyOptions({ visible: showMa })
    maSlow.applyOptions({ visible: showMa })
    maFast.setData(showMa ? smaSeries(bars, 20) : [])
    maSlow.setData(showMa ? smaSeries(bars, 50) : [])
  }, [bars, showMa])

  // Alert thresholds as dashed horizontal lines. Rebuilt only when the alert set
  // changes; a hit alert dims and turns dotted so it reads as already passed.
  useEffect(() => {
    const candles = candleRef.current
    if (!candles) return
    alertLinesRef.current = alertLines ?? []
    for (const line of priceLinesRef.current) candles.removePriceLine(line)
    priceLinesRef.current = alertLinesRef.current.map((alert) =>
      candles.createPriceLine({
        price: alert.price,
        color: alert.fired
          ? ALERT_FIRED
          : alert.direction === 'above'
            ? UP
            : DOWN,
        lineWidth: 1,
        lineStyle: alert.fired ? LineStyle.Dotted : LineStyle.Dashed,
        axisLabelVisible: true,
        title: alert.direction === 'above' ? 'alert ▲' : 'alert ▼',
      }),
    )
    // Re-set the same bars so autoscale recomputes with the new thresholds,
    // without touching the time range.
    if (barsRef.current.length > 0) candles.setData(candleData(barsRef.current))
  }, [alertLines])

  return <div ref={containerRef} className="chart-canvas" />
}

/** The legend lives in HTML so it can use the app's type scale. */
export function ChartLegend({ bar, symbol }: { bar: Bar | null; symbol: string }) {
  if (!bar) {
    return (
      <div className="chart-legend chart-legend--idle">
        <span className="chart-legend__symbol">{symbol}</span>
      </div>
    )
  }

  const change = bar.close - bar.open
  const pct = bar.open ? (change / bar.open) * 100 : 0
  const tone = change > 0 ? 'up' : change < 0 ? 'down' : 'flat'

  return (
    <div className="chart-legend">
      <span className="chart-legend__symbol">{symbol}</span>
      <span className="chart-legend__pair">
        <em>O</em> {fmtNum(bar.open)}
      </span>
      <span className="chart-legend__pair">
        <em>H</em> {fmtNum(bar.high)}
      </span>
      <span className="chart-legend__pair">
        <em>L</em> {fmtNum(bar.low)}
      </span>
      <span className="chart-legend__pair">
        <em>C</em> {fmtNum(bar.close)}
      </span>
      <span className={`chart-legend__pair chart-legend__change ${tone}`}>
        {pct >= 0 ? '+' : '−'}
        {fmtNum(Math.abs(pct))}%
      </span>
      <span className="chart-legend__pair">
        <em>V</em> {fmtNum(bar.volume, 0)}
      </span>
    </div>
  )
}
