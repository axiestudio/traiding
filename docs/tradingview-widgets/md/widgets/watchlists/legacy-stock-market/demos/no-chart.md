# Hot lists

The [Stock Market widget](https://www.tradingview.com/widget-docs/widgets/watchlists/stock-market/) ships with multiple customization options.
By default, the widget contains hot lists and the chart. If you are looking for a concise yet informative solution, you can display the hot lists only.
To do this, you should enable the *Hide chart* option in the widget constructor.

## Embed code

```html
<!-- TradingView Widget BEGIN -->
<div class="tradingview-widget-container">
  <div class="tradingview-widget-container__widget"></div>
  <div class="tradingview-widget-copyright"><a href="https://www.tradingview.com/markets/stocks-usa/?utm_source=www.tradingview.com&amp;utm_medium=widget_new&amp;utm_campaign=hotlists" rel="noopener nofollow" target="_blank"><span class="blue-text">Stocks today</span></a><span class="trademark"> by TradingView</span></div>
  <script type="text/javascript" src="https://s3.tradingview.com/external-embedding/embed-widget-hotlists.js" async>
  {
  "colorTheme": "light",
  "dateRange": "1D",
  "exchange": "US",
  "showChart": false,
  "locale": "en",
  "width": "300",
  "height": "407",
  "largeChartUrl": "",
  "isTransparent": false,
  "showSymbolLogo": true,
  "showFloatingTooltip": true
}
  </script>
</div>
<!-- TradingView Widget END -->
```

---

## Sitemap

- [All documentation pages](https://www.tradingview.com/widget-docs/llms.txt)
- [Full page map with headings](https://www.tradingview.com/widget-docs/docs_map.md)
