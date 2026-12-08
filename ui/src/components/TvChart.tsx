/**
 * TradingView's Advanced Chart widget, in an iframe.
 *
 * We embed the widget by URL rather than by loading `s3.tradingview.com`'s
 * loader script: the iframe keeps a third-party document out of our own, so the
 * CSP only needs `frame-src` and `script-src` stays `'self'`. See
 * `specs/06-chart-tradingview.md` for the decision and its licensing note.
 *
 * This surface is research only. No order, P/L or backtest number ever comes
 * from it; those stay on Alpaca data.
 */

import { useEffect, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'

const ATTRIBUTION = 'https://www.tradingview.com/'

/**
 * Map an Alpaca symbol onto a TradingView one. Exchanges we cannot infer fall
 * back to the bare ticker, which TradingView resolves against its own search.
 */
export function tvSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase()
  const pair = upper.split('/')
  if (pair.length === 2) {
    if (upper === 'PAXG/USD') return 'OANDA:XAUUSD'
    const quote = pair[1]
    if (quote === 'USD' || quote === 'USDT' || quote === 'USDC') return `COINBASE:${pair[0]}USD`
    return `COINBASE:${pair[0]}${quote}`
  }
  const known: Record<string, string> = {
    AAPL: 'NASDAQ:AAPL',
    MSFT: 'NASDAQ:MSFT',
    NVDA: 'NASDAQ:NVDA',
    AMZN: 'NASDAQ:AMZN',
    GOOGL: 'NASDAQ:GOOGL',
    META: 'NASDAQ:META',
    TSLA: 'NASDAQ:TSLA',
    AMD: 'NASDAQ:AMD',
    NFLX: 'NASDAQ:NFLX',
    SPY: 'AMEX:SPY',
    QQQ: 'NASDAQ:QQQ',
    JPM: 'NYSE:JPM',
    'BRK.B': 'NYSE:BRK.B',
    V: 'NYSE:V',
  }
  return known[upper] ?? upper
}

export function tvEmbedUrl(symbol: string, interval = 'D'): string {
  const params = new URLSearchParams({
    symbol: tvSymbol(symbol),
    interval,
    theme: 'dark',
    style: '1',
    locale: 'en',
    timezone: 'exchange',
    hidesidetoolbar: '0',
    symboledit: '1',
    saveimage: '0',
    withdateranges: '1',
    hide_legend: '0',
    allow_symbol_change: '1',
    utm_source: 'traiding',
  })
  return `https://www.tradingview.com/widgetembed/?${params.toString()}`
}

interface TvChartProps {
  symbol: string
  interval?: string
  onOpenExternal: (url: string) => void
}

/** Rendered centred with a fixed height so the widget never collapses. */
export function TvChart({ symbol, interval = 'D', onOpenExternal }: TvChartProps) {
  const url = tvEmbedUrl(symbol, interval)
  const [loaded, setLoaded] = useState(false)

  // The widget is a third-party document; we cannot read it. A load that never
  // arrives is the only signal we get, so say something rather than show a
  // blank rectangle forever.
  const [stalled, setStalled] = useState(false)
  useEffect(() => {
    setStalled(false)
    if (loaded) return
    const timer = window.setTimeout(() => setStalled(true), 6000)
    return () => window.clearTimeout(timer)
  }, [url, loaded])

  return (
    <div className="tv">
      <iframe
        key={url}
        className="tv__frame"
        src={url}
        title={`${symbol} chart by TradingView`}
        allow="clipboard-write"
        sandbox="allow-scripts allow-same-origin allow-popups"
        referrerPolicy="no-referrer"
        loading="lazy"
        onLoad={() => setLoaded(true)}
      />
      {stalled ? (
        <div className="tv__idle">TV needs internet · switch to Chart</div>
      ) : null}
      <div className="tv__footer">
        <Button
          label="Chart by TradingView"
          variant="ghost"
          size="sm"
          onClick={() => onOpenExternal(ATTRIBUTION)}
        />
      </div>
    </div>
  )
}
