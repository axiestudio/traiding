# Indices overview

The [Symbol Overview widget](https://www.tradingview.com/widget-docs/widgets/charts/symbol-overview.md) supports various trading data including stocks, futures, Forex, Crypto, and more.
This demo provides detailed information on three major US indices: S\&P 500, Nasdaq 100, and Dow Jones Industrial Average (DJIA).
Investors use these indices as benchmarks both for the health of the US stock market and the performance of their own portfolios.
The widget supports multiple time periods allowing you to analyze changes in indices over time.

## Embed code

**HTML**

```html
<!-- TradingView Widget BEGIN -->
<div class="tradingview-widget-container">
    <div class="tradingview-widget-container__widget"></div>
    <div class="tradingview-widget-copyright"><a href="https://www.tradingview.com/markets/?utm_source=www.tradingview.com&amp;utm_medium=widget_new&amp;utm_campaign=symbol-overview" rel="noopener nofollow" target="_blank"><span class="blue-text">World markets</span></a><span class="trademark">&nbsp;by TradingView</span></div>
    <script type="text/javascript" src="https://s3.tradingview.com/external-embedding/embed-widget-symbol-overview.js" async>
    {
        "symbols": [
          [
            "FRED:SP500|1D"
          ],
          [
            "FRED:NDQ100|1D"
          ],
          [
            "BLACKBULL:US30|1D"
          ]
        ],
        "chartOnly": false,
        "width": "100%",
        "height": "100%",
        "locale": "en",
        "colorTheme": "light",
        "autosize": true,
        "showVolume": false,
        "showMA": false,
        "hideDateRanges": false,
        "hideMarketStatus": true,
        "hideSymbolLogo": false,
        "scalePosition": "right",
        "scaleMode": "Normal",
        "fontFamily": "-apple-system, BlinkMacSystemFont, Trebuchet MS, Roboto, Ubuntu, sans-serif",
        "fontSize": "10",
        "noTimeScale": false,
        "valuesTracking": "1",
        "changeMode": "price-and-percent",
        "chartType": "area",
        "lineWidth": 2,
        "lineType": 0,
        "dateRanges": [
          "1d|1",
          "1m|1D",
          "3m|60",
          "12m|1D",
          "60m|1W",
          "all|1M"
        ]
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
                "FRED:SP500|1D"
              ],
              [
                "FRED:NDQ100|1D"
              ],
              [
                "BLACKBULL:US30|1D"
              ]
            ],
            "chartOnly": false,
            "width": 550,
            "height": 400,
            "locale": "en",
            "colorTheme": "light",
            "autosize": false,
            "showVolume": false,
            "showMA": false,
            "hideDateRanges": false,
            "hideMarketStatus": true,
            "hideSymbolLogo": false,
            "scalePosition": "right",
            "scaleMode": "Normal",
            "fontFamily": "-apple-system, BlinkMacSystemFont, Trebuchet MS, Roboto, Ubuntu, sans-serif",
            "fontSize": "10",
            "noTimeScale": false,
            "valuesTracking": "1",
            "changeMode": "price-and-percent",
            "chartType": "area",
            "lineWidth": 2,
            "lineType": 0,
            "dateRanges": [
              "1d|1",
              "1m|1D",
              "3m|60",
              "12m|1D",
              "60m|1W",
              "all|1M"
            ]
          } `;
        container.current.appendChild(script);
      },
      []
    );

    return (
      <div className="tradingview-widget-container" ref={container}>
        <div className="tradingview-widget-container__widget"></div>
        <div className="tradingview-widget-copyright"><a href="https://www.tradingview.com/markets/?utm_source=www.tradingview.com&utm_medium=widget_new&utm_campaign=symbol-overview" rel="noopener nofollow" target="_blank"><span className="blue-text">World markets</span></a><span className="trademark">&nbsp;by TradingView</span></div>
      </div>
    );
  }

  export default memo(TradingViewWidget);
```

---

## Sitemap

- [All documentation pages](https://www.tradingview.com/widget-docs/llms.txt)
- [Full page map with headings](https://www.tradingview.com/widget-docs/docs_map.md)
