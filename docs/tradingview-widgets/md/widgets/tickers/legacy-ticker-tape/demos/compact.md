# Compact layout

The compact layout uses less horizontal space for each ticker item.

In this example we have specified description text for each symbol which is displayed instead of the symbols ticker.

## Embed code

```html
<!-- TradingView Widget BEGIN -->
<div class="tradingview-widget-container">
  <div class="tradingview-widget-container__widget"></div>
  <div class="tradingview-widget-copyright"><a href="https://www.tradingview.com/markets/?utm_source=www.tradingview.com&amp;utm_medium=widget_new&amp;utm_campaign=ticker-tape" rel="noopener nofollow" target="_blank"><span class="blue-text">Ticker tape</span></a><span class="trademark"> by TradingView</span></div>
  <script type="text/javascript" src="https://s3.tradingview.com/external-embedding/embed-widget-ticker-tape.js" async>
  {
    "symbols": [
      {
        "description": "Tesla",
        "proName": "NASDAQ:TSLA"
      },
      {
        "description": "Apple Inc",
        "proName": "NASDAQ:AAPL"
      },
      {
        "description": "Nvidia",
        "proName": "NASDAQ:NVDA"
      },
      {
        "description": "Microsoft",
        "proName": "NASDAQ:MSFT"
      },
      {
        "description": "Advanced Micro Devices",
        "proName": "NASDAQ:AMD"
      },
      {
        "description": "Meta",
        "proName": "NASDAQ:META"
      },
      {
        "description": "Netflix",
        "proName": "NASDAQ:NFLX"
      }
    ],
    "showSymbolLogo": true,
    "colorTheme": "light",
    "isTransparent": false,
    "displayMode": "compact",
    "locale": "en"
  }
  </script>
</div>
<!-- TradingView Widget END -->
```

---

## Sitemap

- [All documentation pages](https://www.tradingview.com/widget-docs/llms.txt)
- [Full page map with headings](https://www.tradingview.com/widget-docs/docs_map.md)
