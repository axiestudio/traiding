/**
 * Technicals strip: RSI, MACD histogram, ATR and where price sits in its bands.
 *
 * One row, mono, no chart. It answers the question a trader asks before clicking
 * anything: is this name stretched, trending, or quiet? The numbers come from
 * Rust (`get_technicals`), computed with the same `ta` crate the backtest and the
 * loop use, so the strip can never disagree with a signal.
 */

import { useEffect, useState } from 'react'

import { api, apiError, fmtNum } from '../api'
import type { Technicals } from '../api'

interface TechnicalsStripProps {
  symbol: string
  /** Bump to refetch, e.g. after a range change clears the bar cache. */
  refreshKey?: string
}

export function TechnicalsStrip({ symbol, refreshKey }: TechnicalsStripProps) {
  const [read, setRead] = useState<Technicals | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api
      .getTechnicals(symbol, 220)
      .then((next) => {
        if (!cancelled) {
          setRead(next)
          setError('')
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setRead(null)
          setError(apiError(err))
        }
      })
    return () => {
      cancelled = true
    }
  }, [symbol, refreshKey])

  if (error) {
    return (
      <div className="ta-strip ta-strip--muted" title={error}>
        <span>Technicals</span>
        <span>—</span>
      </div>
    )
  }

  if (!read) {
    return (
      <div className="ta-strip ta-strip--muted">
        <span>Technicals</span>
        <span>—</span>
      </div>
    )
  }

  const rsi = read.rsi
  const rsiTone = rsi === null ? 'flat' : rsi >= 70 ? 'up' : rsi <= 30 ? 'down' : 'flat'
  const hist = read.macdHistogram
  const band = bandPosition(read)

  return (
    <div className="ta-strip" title="Daily closes">
      <span className="ta-strip__item">
        <em>RSI</em>
        <b className={rsiTone}>{rsi === null ? '—' : fmtNum(rsi, 1)}</b>
      </span>
      <span className="ta-strip__item">
        <em>MACD</em>
        <b className={hist === null ? 'flat' : hist > 0 ? 'up' : hist < 0 ? 'down' : 'flat'}>
          {hist === null ? '—' : fmtNum(hist, 2)}
        </b>
      </span>
      <span className="ta-strip__item">
        <em>ATR</em>
        <b>{read.atrPct === null ? '—' : `${fmtNum(read.atrPct, 1)}%`}</b>
      </span>
      <span className="ta-strip__item">
        <em>Bands</em>
        <b>{band === null ? '—' : `${band >= 0 ? '+' : '−'}${fmtNum(Math.abs(band), 1)}%`}</b>
      </span>
    </div>
  )
}

/**
 * Where the close sits relative to the band midpoint, in percent of the band
 * half-width: 0 % is the middle, ±100 % touches an edge, beyond is a breakout.
 */
function bandPosition(read: Technicals): number | null {
  const { close, bbUpper, bbLower } = read
  if (close === null || bbUpper === null || bbLower === null) return null
  const half = (bbUpper - bbLower) / 2
  const middle = (bbUpper + bbLower) / 2
  if (half <= 0) return null
  return ((close - middle) / half) * 100
}
