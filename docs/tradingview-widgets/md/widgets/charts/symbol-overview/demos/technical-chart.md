# Technical analysis chart

The [Symbol Overview widget](https://www.tradingview.com/widget-docs/widgets/charts/symbol-overview.md) ships with multiple technical analysis features.
This demo shows the AAPL security with Moving Average, which helps identify trends and potential areas of support or resistance.
Besides, the Volume indicator is added to the chart, providing you with additional information on the market activity and sentiment.

As you hover over the candles on the chart, OHLC (Open, High, Low, Close) values are displayed in the legend for your reference.

## Embed code

**HTML**

```html
<!-- TradingView Widget BEGIN -->
<div class="tradingview-widget-container">
    <div class="tradingview-widget-container__widget"></div>
    <div class="tradingview-widget-copyright"><a href="https://www.tradingview.com/symbols/NASDAQ-AAPL/?utm_source=www.tradingview.com&amp;utm_medium=widget_new&amp;utm_campaign=symbol-overview" rel="noopener nofollow" target="_blank"><span class="blue-text">Apple stock price</span></a><span class="trademark">&nbsp;by TradingView</span></div>
    <script type="text/javascript" src="https://s3.tradingview.com/external-embedding/embed-widget-symbol-overview.js" async>
    {
      "symbols": [
        [
          "Apple",
          "AAPL|12M"
        ]
      ],
      "chartOnly": false,
      "width": "100%",
      "height": "100%",
      "locale": "en",
      "colorTheme": "light",
      "autosize": true,
      "showVolume": true,
      "showMA": true,
      "hideDateRanges": false,
      "hideMarketStatus": false,
      "hideSymbolLogo": false,
      "scalePosition": "right",
      "scaleMode": "Normal",
      "fontFamily": "-apple-system, BlinkMacSystemFont, Trebuchet MS, Roboto, Ubuntu, sans-serif",
      "fontSize": "10",
      "noTimeScale": false,
      "valuesTracking": "3",
      "changeMode": "price-only",
      "chartType": "candlesticks",
      "maLineColor": "#2962FF",
      "maLineWidth": 1,
      "maLength": 9,
      "lineType": 0,
      "dateRanges": [
        "1w|60",
        "1m|1D",
        "6m|120",
        "12m|1D",
        "60m|1W"
      ],
      "downColor": "#f7525f",
      "upColor": "#22ab94",
      "borderUpColor": "#22ab94",
      "borderDownColor": "#f7525f",
      "wickUpColor": "#22ab94",
      "wickDownColor": "#f7525f"
    }
    </script>
</div>
<!-- TradingView Widget END -->
```

**React**

```js
// TradingViewWidget.jsx
  import React, { useEffect, useRef, memo } from 'react';

  function TradingViewWidget() {
    const container = useRef();

    useEffect(
      () => {
        const script = document.createElement("script");
        script.src = "https://s3.tradingview.com/external-embedding/embed-widget-symbol-overview.js";
        script.type = "text/javascript";
        script.async = true;
        script.innerHTML = `
        {
          "symbols": [
            [
              "Apple",
              "AAPL|12M"
            ]
          ],
          "chartOnly": false,
          "width": "800",
          "height": "600",
          "locale": "en",
          "colorTheme": "light",
          "autosize": false,
          "showVolume": true,
          "showMA": true,
          "hideDateRanges": false,
          "hideMarketStatus": false,
          "hideSymbolLogo": false,
          "scalePosition": "right",
          "scaleMode": "Normal",
          "fontFamily": "-apple-system, BlinkMacSystemFont, Trebuchet MS, Roboto, Ubuntu, sans-serif",
          "fontSize": "10",
          "noTimeScale": false,
          "valuesTracking": "3",
          "changeMode": "price-only",
          "chartType": "candlesticks",
          "maLineColor": "#2962FF",
          "maLineWidth": 1,
          "maLength": 9,
          "lineType": 0,
          "dateRanges": [
            "1w|60",
            "1m|1D",
            "6m|120",
            "12m|1D",
            "60m|1W"
          ],
          "downColor": "#f7525f",
          "upColor": "#22ab94",
          "borderUpColor": "#22ab94",
          "borderDownColor": "#f7525f",
          "wickUpColor": "#22ab94",
          "wickDownColor": "#f7525f"
        },
      []
    );

    return (
      <div className="tradingview-widget-container" ref={container}>
        <div className="tradingview-widget-container__widget"></div>
        <div className="tradingview-widget-copyright"><a href="https://www.tradingview.com/symbols/NASDAQ-AAPL/?utm_source=www.tradingview.com&utm_medium=widget_new&utm_campaign=symbol-overview" rel="noopener nofollow" target="_blank"><span className="blue-text">Apple stock price</span></a><span className="trademark">&nbsp;by TradingView</span></div>
      </div>
    );
  }

  export default memo(TradingViewWidget);
```

---

## Sitemap

- [All documentation pages](https://www.tradingview.com/widget-docs/llms.txt)
- [Full page map with headings](https://www.tradingview.com/widget-docs/docs_map.md)
