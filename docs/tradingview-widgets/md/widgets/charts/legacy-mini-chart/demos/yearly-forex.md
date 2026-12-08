# Yearly Forex

The [Legacy Mini Chart widget](https://www.tradingview.com/widget-docs/widgets/charts/legacy-mini-chart.md) below provides an overview of the EUR/USD exchange rate over a 12-month period.
Unlike the [compact layout](https://www.tradingview.com/widget-docs/widgets/charts/legacy-mini-chart/demos/compact-yearly-forex.md),
this layout displays a full price chart along with the symbol name, description, time scale, and price change indicator.

This comprehensive layout allows delivering essential market information within your web page.
The larger chart area accommodates more data points, providing a clearer picture of price action over the year.
This layout can be useful for users to interpret trends, resistance levels, and other critical market dynamics.

## Embed code

```html
<!-- TradingView Widget BEGIN -->
    <div class="tradingview-widget-container">
      <div class="tradingview-widget-container__widget"></div>
      <div class="tradingview-widget-copyright"><a href="https://www.tradingview.com/symbols/EURUSD/?exchange=FX&amp;utm_source=www.tradingview.com&amp;utm_medium=widget_new&amp;utm_campaign=mini-symbol-overview" rel="noopener nofollow" target="_blank"><span class="blue-text">EURUSD rate</span></a><span class="trademark"> by TradingView</span></div>
      <script type="text/javascript" src="https://s3.tradingview.com/external-embedding/embed-widget-mini-symbol-overview.js" async>
      {
      "symbol": "FX:EURUSD",
      "width": "100%",
      "height": "100%",
      "locale": "en",
      "dateRange": "12M",
      "colorTheme": "light",
      "trendLineColor": "rgba(0, 0, 0, 1)",
      "underLineColor": "rgba(152, 152, 152, 1)",
      "underLineBottomColor": "rgba(152, 152, 152, 0)",
      "isTransparent": false,
      "autosize": true,
      "largeChartUrl": ""
    }
      </script>
    </div>
    <!-- TradingView Widget END -->
```

---

## Sitemap

- [All documentation pages](https://www.tradingview.com/widget-docs/llms.txt)
- [Full page map with headings](https://www.tradingview.com/widget-docs/docs_map.md)
