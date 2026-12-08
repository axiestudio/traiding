/**
 * The TradingView widget catalogue.
 *
 * One entry per widget page in `docs/tradingview-widgets/md/widgets`. Most
 * widgets ship in two formats — a Web Component (`<tv-*>`, TradingView's
 * recommended one) and a legacy iframe loader — so an entry carries both and
 * the pane decides which to mount.
 *
 * Option names are the widget's own: a Web Component turns them into attributes
 * (camelCase becomes kebab-case), the iframe passes them as the JSON config its
 * loader has always taken. That is why `wc` and `frame` are separate functions
 * instead of one shared map: the two formats disagree on small things (the
 * `theme` attribute against the `colorTheme` key), and pretending otherwise
 * produces widgets that render with the wrong colours.
 */

export type TvCategory =
  | 'charts'
  | 'watchlists'
  | 'tickers'
  | 'heatmaps'
  | 'screeners'
  | 'symbol'
  | 'news'
  | 'calendars'
  | 'economics'

export const TV_CATEGORIES: { id: TvCategory; label: string }[] = [
  { id: 'charts', label: 'Charts' },
  { id: 'watchlists', label: 'Watchlists' },
  { id: 'tickers', label: 'Tickers' },
  { id: 'heatmaps', label: 'Heatmaps' },
  { id: 'screeners', label: 'Screeners' },
  { id: 'symbol', label: 'Symbol' },
  { id: 'news', label: 'News' },
  { id: 'calendars', label: 'Calendars' },
  { id: 'economics', label: 'Economics' },
]

export interface TvContext {
  /** TradingView symbol, e.g. `NASDAQ:AAPL`. */
  symbol: string
  /** The current symbol first, then a few liquid names. */
  symbols: string[]
  /** `1`, `60`, `D`, `W`, `M` — only the charting widgets read it. */
  interval: string
  theme: 'dark' | 'light'
  /** Widget background over the terminal, from the `transparent` switch. */
  transparent: boolean
  /** Their locale code; `en` unless changed. */
  locale: string
}

type Args = Record<string, unknown>

export interface TvChoice {
  value: string
  label: string
}

/**
 * One knob the pane offers on top of the widget's defaults.
 *
 * `key` is the option name the Web Component format uses; `frameKey` is the
 * legacy name when the two formats disagree (`hide-side-toolbar` against
 * `hide_side_toolbar`). Only names a builder actually writes are offered — an
 * option nobody reads is a lie in the UI.
 */
export interface TvOption {
  key: string
  frameKey?: string
  label: string
  kind: 'select' | 'toggle'
  choices?: TvChoice[]
  value: string
}

export interface TvWidget {
  id: string
  title: string
  category: TvCategory
  /** Custom element name, when TradingView publishes a Web Component. */
  tag?: string
  /** Legacy iframe loader, when TradingView publishes one. */
  embed?: string
  /** Doc page, relative to `docs/tradingview-widgets/md/`. */
  doc: string
  /** The widget charts, so the pane offers an interval. */
  interval?: boolean
  /** Widget-specific knobs the pane offers beside the shared ones. */
  options?: TvOption[]
  wc?: (ctx: TvContext) => Args
  frame?: (ctx: TvContext) => Args
  /**
   * The iframe URL form of the widget, when TradingView serves one. Preferred
   * over the loader script: no third-party script runs in our document and the
   * parameter names are the widget's own.
   */
  frameUrl?: (config: Args) => string
}

const tape = (ctx: TvContext) => ctx.symbols.map((proName) => ({ proName }))
const listed = (ctx: TvContext) => ctx.symbols.map((s) => ({ s, d: s.split(':').pop() }))
const h = { width: '100%', height: '100%', locale: 'en' }

export const TV_WIDGETS: TvWidget[] = [
  /* ---------------------------------------------------------------- charts */
  {
    id: 'advanced-chart',
    title: 'Advanced Chart',
    category: 'charts',
    tag: 'tv-advanced-chart',
    embed: 'advanced-chart',
    doc: 'widgets/charts/advanced-chart.md',
    interval: true,
    options: [
      {
        key: 'style',
        label: 'Style',
        kind: 'select',
        value: '1',
        choices: [
          { value: '1', label: 'Candles' },
          { value: '0', label: 'Bars' },
          { value: '2', label: 'Line' },
          { value: '3', label: 'Area' },
        ],
      },
      {
        key: 'timezone',
        label: 'Timezone',
        kind: 'select',
        value: 'exchange',
        choices: [
          { value: 'exchange', label: 'Exchange' },
          { value: 'Etc/UTC', label: 'UTC' },
          { value: 'America/New_York', label: 'New York' },
        ],
      },
      { key: 'withdateranges', label: 'Date ranges', kind: 'toggle', value: 'true' },
      {
        key: 'hide-side-toolbar',
        frameKey: 'hide_side_toolbar',
        label: 'Hide tools',
        kind: 'toggle',
        value: 'false',
      },
      {
        key: 'allow-symbol-change',
        frameKey: 'allow_symbol_change',
        label: 'Symbol change',
        kind: 'toggle',
        value: 'true',
      },
    ],
    wc: (c) => ({
      symbol: c.symbol,
      interval: c.interval,
      theme: c.theme,
      timezone: 'exchange',
      withdateranges: true,
      'hide-side-toolbar': false,
      'allow-symbol-change': true,
    }),
    frame: (c) => ({
      symbol: c.symbol,
      interval: c.interval,
      theme: c.theme,
      timezone: 'exchange',
      withdateranges: true,
      style: '1',
      hide_side_toolbar: false,
      allow_symbol_change: true,
      save_image: false,
      ...h,
    }),
    frameUrl: (c) => {
      // Every parameter the control strip can change is read back from the
      // config here; a hardcoded value would make a control look dead.
      const flag = (value: unknown, fallback: boolean) => {
        if (typeof value === 'boolean') return value ? '1' : '0'
        if (value === undefined || value === null || value === '') return fallback ? '1' : '0'
        return String(value)
      }
      return `https://www.tradingview.com/widgetembed/?${new URLSearchParams({
        symbol: String(c.symbol),
        interval: String(c.interval),
        theme: String(c.theme),
        style: String(c.style ?? '1'),
        locale: String(c.locale ?? 'en'),
        timezone: String(c.timezone ?? 'exchange'),
        withdateranges: flag(c.withdateranges, true),
        hidesidetoolbar: flag(c.hide_side_toolbar, false),
        symboledit: flag(c.allow_symbol_change, true),
        saveimage: '0',
        allow_symbol_change: flag(c.allow_symbol_change, true),
        utm_source: 'traiding',
      }).toString()}`
    },
  },
  {
    id: 'mini-chart',
    title: 'Mini Chart',
    category: 'charts',
    tag: 'tv-mini-chart',
    embed: 'mini-symbol-overview',
    doc: 'widgets/charts/mini-chart.md',
    options: [
      {
        key: 'dateRange',
        label: 'Range',
        kind: 'select',
        value: '12M',
        choices: [
          { value: '1M', label: '1M' },
          { value: '3M', label: '3M' },
          { value: '12M', label: '12M' },
          { value: '60M', label: '60M' },
          { value: 'ALL', label: 'All' },
        ],
      },
    ],
    wc: (c) => ({ symbol: c.symbol, theme: c.theme }),
    frame: (c) => ({
      symbol: c.symbol,
      colorTheme: c.theme,
      dateRange: '12M',
      isTransparent: true,
      autosize: true,
      ...h,
    }),
  },
  {
    id: 'seasonal-chart',
    title: 'Seasonal Chart',
    category: 'charts',
    tag: 'tv-seasonal-chart',
    doc: 'widgets/charts/seasonal-chart.md',
    interval: true,
    wc: (c) => ({ symbol: c.symbol, interval: c.interval, theme: c.theme }),
  },
  {
    id: 'symbol-overview',
    title: 'Symbol Overview',
    category: 'charts',
    embed: 'symbol-overview',
    doc: 'widgets/charts/symbol-overview.md',
    options: [
      {
        key: 'chartType',
        label: 'Chart',
        kind: 'select',
        value: 'area',
        choices: [
          { value: 'area', label: 'Area' },
          { value: 'line', label: 'Line' },
          { value: 'candlesticks', label: 'Candles' },
        ],
      },
    ],
    frame: (c) => ({
      symbols: c.symbols.slice(0, 1).map((s) => [s, `${s.split(':').pop()} · 1D`]),
      chartType: 'area',
      colorTheme: c.theme,
      dateRanges: ['1d|1', '1m|30', '3m|60', '12m|1D', '60m|1W', 'ytd|1D'],
      autosize: true,
      ...h,
    }),
  },

  /* ----------------------------------------------------------- watchlists */
  {
    id: 'market-summary',
    title: 'Market Summary',
    category: 'watchlists',
    tag: 'tv-market-summary',
    doc: 'widgets/watchlists/market-summary.md',
    wc: (c) => ({ symbols: c.symbols, theme: c.theme }),
  },
  {
    id: 'market-overview',
    title: 'Market Overview',
    category: 'watchlists',
    tag: 'tv-market-overview',
    doc: 'widgets/watchlists/market-overview.md',
    wc: (c) => ({ title: 'Markets', symbols: c.symbols, theme: c.theme }),
  },
  {
    id: 'world-market-summary',
    title: 'World Market Summary',
    category: 'watchlists',
    tag: 'tv-world-market-summary',
    doc: 'widgets/watchlists/world-market-summary.md',
    wc: (c) => ({ theme: c.theme }),
  },
  {
    id: 'market-data',
    title: 'Market Data',
    category: 'watchlists',
    tag: 'tv-market-data',
    doc: 'widgets/watchlists/market-data.md',
    wc: (c) => ({ symbols: c.symbols, theme: c.theme }),
  },
  {
    id: 'market-overview-legacy',
    title: 'Market Overview · legacy',
    category: 'watchlists',
    embed: 'market-overview',
    doc: 'widgets/watchlists/legacy-market-overview.md',
    options: [
      { key: 'showChart', label: 'Mini chart', kind: 'toggle', value: 'true' },
      { key: 'showSymbolLogo', label: 'Logos', kind: 'toggle', value: 'true' },
    ],
    frame: (c) => ({
      title: 'Markets',
      tabs: [{ title: 'Symbols', symbols: listed(c) }],
      colorTheme: c.theme,
      autosize: true,
      showChart: true,
      showSymbolLogo: true,
      showFloatingTooltip: true,
      ...h,
    }),
  },
  {
    id: 'market-quotes-legacy',
    title: 'Market Quotes · legacy',
    category: 'watchlists',
    embed: 'market-quotes',
    doc: 'widgets/watchlists/legacy-market-quotes.md',
    frame: (c) => ({
      title: 'Quotes',
      symbolsGroups: [{ name: 'Markets', symbols: listed(c) }],
      colorTheme: c.theme,
      showSymbolLogo: true,
      ...h,
    }),
  },
  {
    id: 'stock-market-legacy',
    title: 'Stock Market · legacy',
    category: 'watchlists',
    embed: 'hotlists',
    doc: 'widgets/watchlists/legacy-stock-market.md',
    frame: (c) => ({
      exchange: 'US',
      showChart: true,
      colorTheme: c.theme,
      showSymbolLogo: true,
      ...h,
    }),
  },

  /* -------------------------------------------------------------- tickers */
  {
    id: 'ticker-tape',
    title: 'Ticker Tape',
    category: 'tickers',
    tag: 'tv-ticker-tape',
    doc: 'widgets/tickers/ticker-tape.md',
    options: [
      {
        key: 'direction',
        label: 'Direction',
        kind: 'select',
        value: 'horizontal',
        choices: [
          { value: 'horizontal', label: 'Across' },
          { value: 'vertical', label: 'Down' },
        ],
      },
      {
        key: 'item-size',
        frameKey: 'displayMode',
        label: 'Density',
        kind: 'select',
        value: 'regular',
        choices: [
          { value: 'regular', label: 'Regular' },
          { value: 'compact', label: 'Compact' },
        ],
      },
    ],
    wc: (c) => ({
      symbols: c.symbols,
      'item-size': 'regular',
      direction: 'horizontal',
      theme: c.theme,
    }),
  },
  {
    id: 'ticker-tag',
    title: 'Ticker Tag',
    category: 'tickers',
    tag: 'tv-ticker-tag',
    doc: 'widgets/tickers/ticker-tag.md',
    wc: (c) => ({ symbol: c.symbol, theme: c.theme }),
  },
  {
    id: 'tickers',
    title: 'Tickers',
    category: 'tickers',
    tag: 'tv-tickers',
    doc: 'widgets/tickers/tickers.md',
    wc: (c) => ({ symbols: c.symbols, theme: c.theme }),
  },
  {
    id: 'single-ticker',
    title: 'Single Ticker',
    category: 'tickers',
    tag: 'tv-single-ticker',
    doc: 'widgets/tickers/single-ticker.md',
    wc: (c) => ({ symbol: c.symbol, theme: c.theme }),
  },
  {
    id: 'ticker-tape-legacy',
    title: 'Ticker Tape · legacy',
    category: 'tickers',
    embed: 'ticker-tape',
    doc: 'widgets/tickers/legacy-ticker-tape.md',
    options: [
      {
        key: 'displayMode',
        label: 'Density',
        kind: 'select',
        value: 'adaptive',
        choices: [
          { value: 'adaptive', label: 'Adaptive' },
          { value: 'regular', label: 'Regular' },
          { value: 'compact', label: 'Compact' },
        ],
      },
    ],
    frame: (c) => ({
      symbols: tape(c),
      colorTheme: c.theme,
      isTransparent: true,
      displayMode: 'adaptive',
      locale: 'en',
      showSymbolLogo: true,
    }),
  },
  {
    id: 'ticker-legacy',
    title: 'Ticker · legacy',
    category: 'tickers',
    embed: 'tickers',
    doc: 'widgets/tickers/legacy-ticker.md',
    frame: (c) => ({
      symbols: tape(c),
      colorTheme: c.theme,
      isTransparent: true,
      showSymbolLogo: true,
      locale: 'en',
    }),
  },
  {
    id: 'single-ticker-legacy',
    title: 'Single Ticker · legacy',
    category: 'tickers',
    embed: 'single-ticker',
    doc: 'widgets/tickers/legacy-single-ticker.md',
    frame: (c) => ({ symbol: c.symbol, colorTheme: c.theme, isTransparent: true, ...h }),
  },

  /* ------------------------------------------------------------- heatmaps */
  {
    id: 'heatmap',
    title: 'Heatmap',
    category: 'heatmaps',
    tag: 'tv-heatmap',
    doc: 'widgets/heatmaps/heatmap.md',
    options: [
      {
        key: 'dataSource',
        label: 'Market',
        kind: 'select',
        value: 'SPX500',
        choices: [
          { value: 'SPX500', label: 'S&P 500' },
          { value: 'NASDAQ100', label: 'Nasdaq 100' },
          { value: 'AllUSEtf', label: 'US ETFs' },
          { value: 'Crypto', label: 'Crypto' },
          { value: 'Forex', label: 'Forex' },
        ],
      },
      {
        key: 'grouping',
        label: 'Group by',
        kind: 'select',
        value: 'sector',
        choices: [
          { value: 'sector', label: 'Sector' },
          { value: 'industry', label: 'Industry' },
          { value: 'asset_class', label: 'Asset class' },
        ],
      },
    ],
    wc: (c) => ({ dataSource: 'SPX500', grouping: 'sector', theme: c.theme }),
  },
  {
    id: 'forex-table',
    title: 'Forex Table',
    category: 'heatmaps',
    tag: 'tv-forex-table',
    doc: 'widgets/heatmaps/forex-table.md',
    wc: (c) => ({ theme: c.theme }),
  },
  {
    id: 'stock-heatmap-legacy',
    title: 'Stock Heatmap · legacy',
    category: 'heatmaps',
    embed: 'stock-heatmap',
    doc: 'widgets/heatmaps/legacy-stock-heatmap.md',
    options: [
      {
        key: 'dataSource',
        label: 'Market',
        kind: 'select',
        value: 'SPX500',
        choices: [
          { value: 'SPX500', label: 'S&P 500' },
          { value: 'NASDAQ100', label: 'Nasdaq 100' },
          { value: 'AllUSEtf', label: 'US ETFs' },
        ],
      },
      {
        key: 'grouping',
        label: 'Group by',
        kind: 'select',
        value: 'sector',
        choices: [
          { value: 'sector', label: 'Sector' },
          { value: 'industry', label: 'Industry' },
          { value: 'no_group', label: 'None' },
        ],
      },
    ],
    frame: (c) => ({
      dataSource: 'SPX500',
      blockSize: 'market_cap_basic',
      blockColor: 'change',
      grouping: 'sector',
      colorTheme: c.theme,
      hasTopBar: true,
      isZoomEnabled: true,
      hasSymbolTooltip: true,
      ...h,
    }),
  },
  {
    id: 'etf-heatmap-legacy',
    title: 'ETF Heatmap · legacy',
    category: 'heatmaps',
    embed: 'etf-heatmap',
    doc: 'widgets/heatmaps/legacy-etf-heatmap.md',
    frame: (c) => ({
      dataSource: 'AllUSEtf',
      blockSize: 'aum',
      blockColor: 'change',
      grouping: 'asset_class',
      colorTheme: c.theme,
      ...h,
    }),
  },
  {
    id: 'crypto-heatmap-legacy',
    title: 'Crypto Heatmap · legacy',
    category: 'heatmaps',
    embed: 'crypto-coins-heatmap',
    doc: 'widgets/heatmaps/legacy-crypto-heatmap.md',
    frame: (c) => ({
      dataSource: 'Crypto',
      blockSize: 'market_cap_calc',
      blockColor: 'change',
      colorTheme: c.theme,
      ...h,
    }),
  },
  {
    id: 'forex-heatmap-legacy',
    title: 'Forex Heatmap · legacy',
    category: 'heatmaps',
    embed: 'forex-heatmap',
    doc: 'widgets/heatmaps/legacy-forex-heatmap.md',
    frame: (c) => ({ colorTheme: c.theme, ...h }),
  },
  {
    id: 'forex-cross-rates-legacy',
    title: 'Forex Cross Rates · legacy',
    category: 'heatmaps',
    embed: 'forex-cross-rates',
    doc: 'widgets/heatmaps/legacy-forex-cross-rates.md',
    frame: (c) => ({ colorTheme: c.theme, ...h }),
  },

  /* ------------------------------------------------------------ screeners */
  {
    id: 'screener',
    title: 'Screener',
    category: 'screeners',
    tag: 'tv-screener',
    doc: 'widgets/screeners/screener.md',
    options: [
      {
        key: 'market',
        label: 'Market',
        kind: 'select',
        value: 'america',
        choices: [
          { value: 'america', label: 'US' },
          { value: 'crypto', label: 'Crypto' },
          { value: 'forex', label: 'Forex' },
        ],
      },
    ],
    wc: (c) => ({ market: 'america', theme: c.theme }),
  },
  {
    id: 'screener-legacy',
    title: 'Screener · legacy',
    category: 'screeners',
    embed: 'screener',
    doc: 'widgets/screeners/legacy-screener.md',
    options: [
      {
        key: 'market',
        label: 'Market',
        kind: 'select',
        value: 'america',
        choices: [
          { value: 'america', label: 'US' },
          { value: 'crypto', label: 'Crypto' },
          { value: 'forex', label: 'Forex' },
        ],
      },
    ],
    frame: (c) => ({
      market: 'america',
      defaultColumn: 'overview',
      defaultScreen: 'general',
      showToolbar: true,
      colorTheme: c.theme,
      ...h,
    }),
  },
  {
    id: 'crypto-screener-legacy',
    title: 'Crypto Screener · legacy',
    category: 'screeners',
    embed: 'crypto-mkt-screener',
    doc: 'widgets/screeners/legacy-crypto-mkt-screener.md',
    frame: (c) => ({
      defaultColumn: 'overview',
      defaultScreen: 'general',
      showToolbar: true,
      colorTheme: c.theme,
      ...h,
    }),
  },

  /* ------------------------------------------------------- symbol details */
  {
    id: 'company-profile',
    title: 'Company Profile',
    category: 'symbol',
    tag: 'tv-company-profile',
    doc: 'widgets/symbol-details/company-profile.md',
    wc: (c) => ({ symbol: c.symbol, theme: c.theme }),
  },
  {
    id: 'fundamental-data',
    title: 'Fundamental Data',
    category: 'symbol',
    tag: 'tv-fundamental-data',
    doc: 'widgets/symbol-details/fundamental-data.md',
    wc: (c) => ({ symbol: c.symbol, theme: c.theme }),
  },
  {
    id: 'symbol-info',
    title: 'Symbol Info',
    category: 'symbol',
    embed: 'symbol-info',
    doc: 'widgets/symbol-details/symbol-info.md',
    frame: (c) => ({ symbol: c.symbol, colorTheme: c.theme, isTransparent: true, ...h }),
  },
  {
    id: 'technical-analysis',
    title: 'Technical Analysis',
    category: 'symbol',
    tag: 'tv-technical-analysis',
    doc: 'widgets/symbol-details/technical-analysis.md',
    interval: true,
    wc: (c) => ({ symbol: c.symbol, interval: c.interval, theme: c.theme }),
  },
  {
    id: 'company-profile-legacy',
    title: 'Company Profile · legacy',
    category: 'symbol',
    embed: 'symbol-profile',
    doc: 'widgets/symbol-details/legacy-company-profile.md',
    frame: (c) => ({ symbol: c.symbol, colorTheme: c.theme, isTransparent: true, ...h }),
  },
  {
    id: 'technical-analysis-legacy',
    title: 'Technical Analysis · legacy',
    category: 'symbol',
    embed: 'technical-analysis',
    doc: 'widgets/symbol-details/legacy-technical-analysis.md',
    interval: true,
    options: [
      {
        key: 'displayMode',
        label: 'Mode',
        kind: 'select',
        value: 'single',
        choices: [
          { value: 'single', label: 'Single' },
          { value: 'multiple', label: 'Multiple' },
        ],
      },
    ],
    frame: (c) => ({
      symbol: c.symbol,
      interval: c.interval === 'D' ? '1D' : c.interval,
      colorTheme: c.theme,
      displayMode: 'single',
      isTransparent: true,
      showIntervalTabs: true,
      ...h,
    }),
  },

  /* ---------------------------------------------------------------- news */
  {
    id: 'news-feed',
    title: 'News Feed',
    category: 'news',
    tag: 'tv-news-feed',
    doc: 'widgets/news/news-feed.md',
    wc: (c) => ({ symbol: c.symbol, theme: c.theme }),
  },
  {
    id: 'top-stories-legacy',
    title: 'Top Stories · legacy',
    category: 'news',
    embed: 'timeline',
    doc: 'widgets/news/legacy-top-stories.md',
    frame: (c) => ({
      feedMode: 'all_symbols',
      colorTheme: c.theme,
      isTransparent: true,
      displayMode: 'regular',
      ...h,
    }),
  },

  /* ----------------------------------------------------------- calendars */
  {
    id: 'economic-calendar',
    title: 'Economic Calendar',
    category: 'calendars',
    tag: 'tv-economic-calendar',
    doc: 'widgets/calendars/economic-calendar.md',
    wc: (c) => ({ theme: c.theme }),
  },
  {
    id: 'economic-calendar-legacy',
    title: 'Economic Calendar · legacy',
    category: 'calendars',
    embed: 'events',
    doc: 'widgets/calendars/legacy-economic-calendar.md',
    options: [
      {
        key: 'importanceFilter',
        label: 'Importance',
        kind: 'select',
        value: '-1,0,1',
        choices: [
          { value: '-1,0,1', label: 'All' },
          { value: '0,1', label: 'Medium +' },
          { value: '1', label: 'High only' },
        ],
      },
    ],
    frame: (c) => ({
      colorTheme: c.theme,
      isTransparent: true,
      importanceFilter: '-1,0,1',
      countryFilter: 'us,eu,gb,jp,cn,de',
      ...h,
    }),
  },

  /* ----------------------------------------------------------- economics */
  {
    id: 'economic-map',
    title: 'Economic Map',
    category: 'economics',
    tag: 'tv-economic-map',
    doc: 'widgets/economics/economic-map.md',
    wc: (c) => ({ theme: c.theme }),
  },
]

/** The intervals the charting widgets accept, in their own codes. */
export const TV_INTERVALS = [
  { value: '1', label: '1m' },
  { value: '5', label: '5m' },
  { value: '15', label: '15m' },
  { value: '60', label: '1h' },
  { value: '240', label: '4h' },
  { value: 'D', label: '1D' },
  { value: 'W', label: '1W' },
  { value: 'M', label: '1M' },
]

export function tvWidgetById(id: string): TvWidget | undefined {
  return TV_WIDGETS.find((widget) => widget.id === id)
}

/** The format a widget can actually be mounted in, given a preference. */
export type TvFormat = 'auto' | 'component' | 'frame'

export function resolveFormat(widget: TvWidget, preference: TvFormat): 'component' | 'frame' {
  if (preference === 'component' && widget.tag) return 'component'
  if (preference === 'frame' && widget.embed) return 'frame'
  if (widget.tag) return 'component'
  return 'frame'
}

/** User choices, by option name. Everything is a string so it round-trips. */
export type TvValues = Record<string, string>

/** The option as the user left it, or its default. */
export function optionValue(option: TvOption, values: TvValues): string {
  return values[option.key] ?? option.value
}

/** True when the built config carries a symbol list rather than one symbol. */
export function hasSymbolList(config: Args): boolean {
  const value = config.symbols
  return Array.isArray(value) || typeof value === 'string'
}

/**
 * The config a widget is mounted with.
 *
 * Order matters: the builder supplies the widget's own option names, the shared
 * context overrides what the pane owns (locale, transparency), and the user's
 * values come last so a pick always wins. The reserved `symbol` and `symbols`
 * keys are read by the caller when it builds the context, not here.
 */
export function buildConfig(
  widget: TvWidget,
  format: 'component' | 'frame',
  ctx: TvContext,
  values: TvValues,
): Args {
  const build = format === 'component' ? widget.wc : widget.frame
  const config: Args = { ...(build ? build(ctx) : {}) }

  if (ctx.locale !== 'en' && 'locale' in config) config.locale = ctx.locale
  if (ctx.transparent) {
    if (format === 'component') config.transparent = true
    else config.isTransparent = true
  }

  const byKey = new Map((widget.options ?? []).map((option) => [option.key, option]))
  for (const [key, raw] of Object.entries(values)) {
    const option = byKey.get(key)
    if (!option) continue
    const target = format === 'frame' ? (option.frameKey ?? option.key) : option.key
    if (option.kind === 'toggle') config[target] = raw === 'true'
    else if (raw === '0') config[target] = 0
    else config[target] = raw
  }

  return config
}
