# What's new

Stay up to date with the latest improvements to TradingView widgets. This page
highlights new features, changes, fixes, and deprecations across both iframe and
Web Component [widget formats](https://www.tradingview.com/widget-docs/widget-formats.md).

:::info

Widget improvements ship automatically to your existing embeds — you don't
need to regenerate the snippet. Regenerate it only when you want to
switch a [widget's format](https://www.tradingview.com/widget-docs/widget-formats.md) or add new configuration options.

:::

---

## October 2026

### Top Stories becomes News Feed

**[News Feed](https://www.tradingview.com/widget-docs/widgets/news/news-feed.md)** brings TradingView's top market
stories to your site. It replaces the legacy Top Stories widget and comes as
a [Web Component](https://www.tradingview.com/widget-docs/widget-formats.md).

- Choose from three feeds: the top stories for every market, for a single
  market (stocks, crypto, currencies, indices, or futures), or for one
  symbol.
- In symbol mode, the feed opens with a ticker pill showing the symbol's
  logo and name. Hovering the pill reveals a chart.
- Lay out stories as a grid of cards that adds columns on wider screens and
  folds into a single list on narrow ones, or as a single-column flow
  with dividers.
- Switch to compact items to fit each story on one line, with the time,
  symbol logos, and headline. More stories fit in less space, and the
  full headline appears on hover.
- The feed updates itself. It checks for new stories every few minutes
  while it is on screen, and the *published … ago* times stay current.
- Each story card shows the related symbols' logos, the publication time,
  and the headline, and opens the story on TradingView. *Keep reading* at
  the bottom leads to the full news page.

:::info[Your existing embeds keep working]

Embed codes generated for the legacy Top Stories widget continue to work
exactly as before — no action is required. To adopt the Web Component
version, generate a fresh embed code from the widget page and update your site.

:::

### Advanced Chart, Screener, Economic Calendar, and Heatmap move to Web Components

More widgets are now available as [Web Components](https://www.tradingview.com/widget-docs/widget-formats.md),
and several legacy widgets now share a single new one:

- **[Advanced Real-Time Chart](https://www.tradingview.com/widget-docs/widgets/charts/advanced-chart.md)** — the
  full TradingView chart.
- **[Screener](https://www.tradingview.com/widget-docs/widgets/screeners/screener.md)** — one widget for stocks,
  forex, crypto pairs, and crypto coins. It replaces the legacy Screener and
  Cryptocurrency Market widgets.
- **[Economic Calendar](https://www.tradingview.com/widget-docs/widgets/calendars/economic-calendar.md)** —
  upcoming economic events and announcements, with filters for importance
  and affected currencies.
- **[Heatmap](https://www.tradingview.com/widget-docs/widgets/heatmaps/heatmap.md)** — one widget for stocks,
  crypto coins, and ETFs. It replaces the legacy Stock, Crypto Coins, and
  ETF heatmaps.

Each of them gains what the Web Component format brings over the legacy
embeds:

- Simpler embed code. One script tag and one HTML element with readable
  attributes, instead of a block of JSON settings:

  ```html
  <script
    type="module"
    src="https://widgets.tradingview-widget.com/w/en/tv-advanced-chart.js"
  ></script>
  <tv-advanced-chart symbol="NASDAQ:AAPL" interval="1D"></tv-advanced-chart>
  ```

- Live changes. Change an attribute from your page's code and the widget
  updates in place, without reloading. On the
  [Advanced Chart](https://www.tradingview.com/widget-docs/widgets/charts/advanced-chart.md), that includes the
  symbol, interval, date range, time zone, chart type, volume, indicators,
  and compare symbols.

- Extensive theming. Light and dark themes plus the same
  [design tokens](https://www.tradingview.com/widget-docs/tutorials/web-components/styling-and-themes.md) as the
  other Web Components, so colors, fonts, and backgrounds can match your
  site. The [theme builder](https://www.tradingview.com/widget-docs/theme-builder.md) works with them too.

:::info[Your existing embeds keep working]

Embed codes generated for the legacy versions of these widgets continue to
work exactly as before — no action is required. To adopt the Web Component
version, generate a fresh embed code from the widget page and update your site.

:::

### Technical Analysis gets a new look and a stats view

**[Technical Analysis](https://www.tradingview.com/widget-docs/widgets/symbol-details/technical-analysis.md)** rates
a symbol from Strong Sell to Strong Buy based on its oscillators and moving
averages. This release gives the rating a new look and more ways to show it.

- Redesigned gauge. The gauge is a segmented arc with the rating shown
  inside it. The needle has a subtle motion that is switched off for
  visitors who prefer reduced motion.
- Signal counts under the gauge. A new display mode shows how many
  indicators point to Sell, Neutral, and Buy under each gauge, as a
  lighter alternative to the full breakdown.
- All display modes with several ratings. When the widget shows the
  Summary, Oscillators, and Moving Averages ratings side by side, you can
  now use any display mode, including the detailed indicator breakdown.
  Previously, the breakdown was available only for a single rating.

### Company Profile speaks your visitors' language

**[Company Profile](https://www.tradingview.com/widget-docs/widgets/symbol-details/company-profile.md)** gives your
visitors a quick overview of a company: its sector, industry, key figures, and
a short business description. That description now appears in the widget's
language rather than always in English, so visitors on localized pages read
about the company in the same language as the rest of your site.

---

## August 2026

### New widget: World Market Summary

**[World Market Summary](https://www.tradingview.com/widget-docs/widgets/watchlists/world-market-summary.md)** —
allows you to track the world's major markets at a glance, comparing the daily performance
of each country's primary stock index.

- Interactive world map. Around 42 countries are shaded by their index's
  percent change, on a seven-bucket red-to-green scale spanning
  ±3%. Hover a covered country to open a chart popover for its index.
- Map or list view. A toggle switches the map for a sortable list with
  country flags, data-status badges, and diverging performance bars.
- Global index coverage. The widget covers benchmark indices from markets across every
  populated continent, with a short disclaimer shown wherever CFD data is
  used.

### New widget: Seasonal Chart

**[Seasonal Chart](https://www.tradingview.com/widget-docs/widgets/charts/seasonal-chart.md)** — reveals seasonal
price patterns by overlaying the last five years of a symbol's daily closes
on a shared calendar year.

- Normalized year lines. Each year is plotted as percent change from its
  first trading day. The current year is drawn thicker for easy
  comparison.
- Interactive legend. Toggle individual years or a per-day
  average line across the visible years, without refetching data.
- Calendar-aligned gridlines. Vertical gridlines and axis labels mark Jan, Apr, Jul, Oct, and Dec, so you can read seasonal moves against the actual calendar quarter.

## July 2026

### New Web Component versions of seven widgets

Seven of our most popular widgets are now available as
[Web Components](https://www.tradingview.com/widget-docs/widget-formats.md). They join Mini Chart, Ticker Tape,
Ticker Tag, Economic Map, and Market Summary that were [added earlier this year](#the-first-web-component-widgets-are-here).

**[Market Overview](https://www.tradingview.com/widget-docs/widgets/watchlists/market-overview.md)** — replaces the
legacy Market Overview and Stock Market widgets.

- Two modes. Pick your own symbols, or switch to market-movers mode to
  surface the hottest assets — the most active, biggest gainers, and
  biggest losers.
- Area chart with a selectable ticker list. The chart sits on top;
  click any row below to plot that symbol.

**[Market Data](https://www.tradingview.com/widget-docs/widgets/watchlists/market-data.md)** — a grouped table of
symbols with two interchangeable views.

- Overview view. Price, change, change %, open, high, low, and
  previous close.
- Performance view. Today's change alongside 1W, 1M, 6M, and 1Y
  returns, with optional heatmap coloring. Neither view was available in
  the previous widget.

**[Tickers](https://www.tradingview.com/widget-docs/widgets/tickers/tickers.md)** — replaces the legacy Ticker
widget.

- Vertical or horizontal layout. A static (non-scrolling) strip in
  either direction.
- Inline mini charts and hover popovers. Each item shows a mini chart;
  hovering reveals a chart or a multi-period performance grid — bringing
  the Ticker Tape upgrades to a widget that had none of them.

**[Single Ticker](https://www.tradingview.com/widget-docs/widgets/tickers/single-ticker.md)** — a compact, chart-free
card for one symbol.

- Symbol summary. Logo, name, market session status, and live price
  with change.
- Per-digit price highlighting. Individual digits light up as quotes
  update.

**[Forex Table](https://www.tradingview.com/widget-docs/widgets/heatmaps/forex-table.md)** — replaces the legacy
Forex Cross Rates and Forex Heatmap widgets.

- N×N currency cross-matrix. Built from your chosen currencies.
- Rate or daily-change view. Show the live exchange rate or the daily
  change %, with heatmap coloring in change mode.

**[Technical Analysis](https://www.tradingview.com/widget-docs/widgets/symbol-details/technical-analysis.md)** — a
buy/sell rating for a symbol.

- Two layout options. Summary gauge only, or Summary plus Oscillators
  and Moving Averages.
- Detailed indicator breakdown. An optional deep-dive into the
  underlying technical indicators.
- Ticker pill in the title. Hover it to see the symbol's latest price
  and chart in a popover.

**[Company Profile](https://www.tradingview.com/widget-docs/widgets/symbol-details/company-profile.md)** — core
company details for a symbol.

- Company summary. Sector, industry, employee count or dividend yield,
  and the business description.
- Refreshed design with ticker pill. The header includes a ticker pill
  — hover it to quick-view the symbol's price and daily chart in a
  popover.

:::info[Your existing embeds keep working]

Embed codes generated for the previous versions of these widgets continue to
work exactly as before — no action is required. To adopt a Web Component
version, generate a fresh embed code from the widget page and update your site.

:::

### Theme builder: multiple themes and importing

The [widgets theme builder](https://www.tradingview.com/widget-docs/theme-builder.md) now lets you work with more
than one design at a time:

- **Save multiple themes** and switch between them, so you can keep several
  brand looks side by side.
- **Import a theme you previously exported** to continue editing it, rather than
  starting from scratch.

*Image: Widgets theme builder*

Themes are standard CSS, so you can scope them to your whole page, a section, or
a single widget. See the
[styling and themes guide](https://www.tradingview.com/widget-docs/tutorials/web-components/styling-and-themes.md) for
how to apply them.

---

## March 2026

### Theme builder: one theme across every widget

The [**widgets theme builder**](https://www.tradingview.com/widget-docs/theme-builder.md) is a new standalone tool for
styling TradingView [Web Component widgets](https://www.tradingview.com/widget-docs/widget-formats.md). Unlike
per-widget constructors, it lets you design a single theme and see it
applied across charts, tickers, maps, and more at the same time — so a page
with several embeds reads as one product rather than a patchwork.

*Image: Widgets theme builder*

The builder exports plain CSS you can scope to a whole page, a section, or a
single widget. Pick a base color in *Basic* mode to derive a full theme, or
switch to *Advanced* for per-token control and independent light and dark
customization.

[**Try the widgets theme builder**](https://widgets.tradingview-widget.com/theme-builder/)
or read the [full guide](https://www.tradingview.com/widget-docs/theme-builder.md).

---

## January 2026

### The first Web Component widgets are here

Introducing [**Web Component widgets**](https://www.tradingview.com/widget-docs/widget-formats.md) — a new format
that renders as a custom HTML element inside your page instead of an iframe.
Compared with iframe embeds, they **load faster** (multiple widgets share a
single loader), **accept CSS token styling** from the host page, and drop into
**any framework or vanilla HTML** like a native element.

The first batch covers widgets that tend to appear
several at a time, where the performance and styling wins are most visible:

- [Ticker Tape](https://www.tradingview.com/widget-docs/widgets/tickers/ticker-tape.md) — a scrolling ticker
  strip, now available in both horizontal and vertical layouts.
- [Mini Chart](https://www.tradingview.com/widget-docs/widgets/charts/mini-chart.md) — a compact chart card for
  a single symbol.
- [Ticker Tag](https://www.tradingview.com/widget-docs/widgets/tickers/ticker-tag.md) — an inline symbol tag
  that opens a chart popover on hover.
- [Economic Map](https://www.tradingview.com/widget-docs/widgets/economics/economic-map.md) — an interactive
  world map of upcoming and recent economic events.
- [Market Summary](https://www.tradingview.com/widget-docs/widgets/watchlists/market-summary.md) — a horizontal
  strip of chart cards for grouping and comparing symbols at a glance.

New to widgets? See [Get started](https://www.tradingview.com/widget-docs/getting-started.md).
Already using iframes? The [widget formats guide](https://www.tradingview.com/widget-docs/widget-formats.md)
compares both formats side by side.

---

## Sitemap

- [All documentation pages](https://www.tradingview.com/widget-docs/llms.txt)
- [Full page map with headings](https://www.tradingview.com/widget-docs/docs_map.md)
