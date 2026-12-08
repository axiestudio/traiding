/**
 * Underwater curve: how far the account sits below its running peak.
 *
 * Drawn with Lightweight Charts like the equity curve. `pct` arrives from Rust
 * already computed, so this component never re-derives drawdown in TypeScript.
 */

import { useEffect, useRef } from 'react'
import {
  AreaSeries,
  ColorType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'

import type { DrawdownPoint } from '../api'

const DOWN = '#ef4444'
const GRID = 'rgba(255, 255, 255, 0.05)'
const AXIS_TEXT = '#8b93a3'

interface UnderwaterChartProps {
  points: DrawdownPoint[]
}

export function UnderwaterChart({ points }: UnderwaterChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: AXIS_TEXT,
        fontFamily: 'ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace',
        fontSize: 10,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: GRID },
        horzLines: { color: GRID },
      },
      rightPriceScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        scaleMargins: { top: 0.08, bottom: 0.04 },
      },
      timeScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        rightOffset: 1,
        fixLeftEdge: true,
      },
      crosshair: {
        vertLine: { color: 'rgba(139, 147, 163, 0.4)', labelBackgroundColor: '#232935' },
        horzLine: { color: 'rgba(139, 147, 163, 0.4)', labelBackgroundColor: '#232935' },
      },
      handleScroll: { mouseWheel: false, pressedMouseMove: false },
      handleScale: { mouseWheel: false, pinch: false },
    })

    const series = chart.addSeries(AreaSeries, {
      lineColor: DOWN,
      topColor: 'rgba(239, 68, 68, 0.32)',
      bottomColor: 'rgba(239, 68, 68, 0.02)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: {
        type: 'custom',
        formatter: (value: number) => `${value.toFixed(1)}%`,
        minMove: 0.1,
      },
    })

    chartRef.current = chart
    seriesRef.current = series

    return () => {
      chart.remove()
      chartRef.current = null
      seriesRef.current = null
    }
  }, [])

  useEffect(() => {
    const series = seriesRef.current
    const chart = chartRef.current
    if (!series || !chart) return

    series.setData(
      points.map((point) => ({
        time: point.time as UTCTimestamp,
        value: point.pct,
      })),
    )

    if (points.length > 0) chart.timeScale().fitContent()
  }, [points])

  return <div ref={containerRef} className="underwater-chart" />
}
