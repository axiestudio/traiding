/**
 * Alpaca symbol → TradingView symbol.
 *
 * TradingView resolves a bare ticker against its own search, but the result is
 * sometimes the wrong listing (a foreign venue, a token pair, a fund). We pin
 * the exchanges we know and let everything else fall through to the bare ticker.
 */

const KNOWN: Record<string, string> = {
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
  return KNOWN[upper] ?? upper
}

/** Venues whose tickers Alpaca can actually trade, so a click can drive the app. */
const US_VENUES = new Set(['NASDAQ', 'NYSE', 'AMEX', 'ARCA', 'NYSEARCA', 'BATS', 'OTC'])

/** Venues that quote crypto; their `BTCUSD` reads as an Alpaca pair. */
const CRYPTO_VENUES = /^(COINBASE|BINANCE|BITSTAMP|KRAKEN|BYBIT|OKX|KUCOIN|BITFINEX|GEMINI)/

/**
 * TradingView symbol → Alpaca symbol, or `null` when Alpaca cannot trade it.
 *
 * This is the inverse of `tvSymbol`, but stricter on purpose: a click inside a
 * widget must never set the terminal to an index, a future or a foreign listing,
 * because every pane downstream would then poll for an asset that does not
 * exist. Unknown venues fall back to opening the symbol in the browser.
 */
export function alpacaSymbol(tv: string): string | null {
  const [exchange, ticker] = tv.trim().toUpperCase().split(':')
  if (!exchange || !ticker) return null

  if (exchange === 'OANDA' && ticker === 'XAUUSD') return 'PAXG/USD'

  if (CRYPTO_VENUES.test(exchange)) {
    const pair = ticker.match(/^([A-Z0-9]{2,10})(USD|USDT|USDC)$/)
    return pair ? `${pair[1]}/${pair[2]}` : null
  }

  if (!US_VENUES.has(exchange)) return null
  return /^[A-Z][A-Z0-9]{0,8}(\.[A-Z])?$/.test(ticker) ? ticker : null
}

/** The liquid names the multi-symbol widgets show beside the current one. */
export const TV_REFERENCE_SYMBOLS = [  'NASDAQ:AAPL',
  'NASDAQ:NVDA',
  'NASDAQ:MSFT',
  'NASDAQ:TSLA',
  'NASDAQ:AMZN',
  'NASDAQ:META',
  'AMEX:SPY',
  'NASDAQ:QQQ',
]
