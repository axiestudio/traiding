# Customize links

When a user clicks a symbol inside a TradingView widget, the widget opens the
corresponding page on TradingView by default. You can redirect these symbol
links to your own site so users stay within your platform.

This guide covers three approaches, from simplest to most flexible:

- [**URL template on a widget**](#url-template-on-a-widget) — set the
  `symbol-url` attribute on an individual widget element.
- [**Global URL template**](#global-url-template) — apply the same URL template
  to every widget on the page at once.
- [**JavaScript event handler**](#javascript-event-handler) — intercept link
  navigation in code for full control.

:::info

Only **symbol links** can be customized. Links to data sources (attributions),
the TradingView logo, and legal/branding links always point to their original
destinations and cannot be overridden.

:::

## URL template on a widget

The quickest way to redirect symbol links is to add a `symbol-url` attribute to
the widget element. The value is a URL template containing placeholder tokens
that are replaced with the actual symbol values at click time.

```html
<tv-mini-chart
	symbol="NASDAQ:AAPL"
	symbol-url="https://example.com/stocks/{tvexchange}/{tvsymbol}"
></tv-mini-chart>
```

When a user clicks the symbol, the widget resolves the template and opens
`https://example.com/stocks/NASDAQ/AAPL` in a new tab.

### Placeholder tokens

| Token | Replaced with | Example for `NASDAQ:AAPL` |
| - | - | - |
| `{tvsymbol}` | Ticker name only | `AAPL` |
| `{tvexchange}` | Exchange code only | `NASDAQ` |
| `{tvprosymbol}` | Full symbol (exchange and ticker) with `:` URL-encoded | `NASDAQ%3AAAPL` |

Token values are automatically URL-encoded so they are safe to use in query
strings and path segments.

**What happens when no placeholder is present?**

If your URL contains no placeholders, the widget appends the full symbol as a
`tvwidgetsymbol` query parameter automatically. For example,
`https://example.com/chart` becomes
`https://example.com/chart?tvwidgetsymbol=NASDAQ%3AAAPL`.

### Security

Only `https://` and `http://` URLs are accepted. Templates with other protocols
(for example, `javascript:`) are silently rejected and fall back to the default
TradingView URL.

## Global URL template

If your page contains multiple widgets and you want every symbol link to point
to the same destination, you can set the URL template once instead of repeating
it on each element.

### Using the settings element

Place a `<tv-custom-settings>` element anywhere on the page with the
`symbol-url` attribute. All widgets on the page automatically pick up this
value.

```html
<tv-custom-settings
	symbol-url="https://example.com/stocks?symbol={tvsymbol}&exchange={tvexchange}"
></tv-custom-settings>

<!-- These widgets use the global symbol-url automatically -->
<tv-mini-chart symbol="NASDAQ:AAPL"></tv-mini-chart>
<tv-ticker-tag symbol="NASDAQ:MSFT"></tv-ticker-tag>
```

:::tip

If a widget also has its own `symbol-url` attribute, the widget-level value
takes priority over the global one.

:::

### Using JavaScript

Alternatively, set the URL template in JavaScript before the widgets load.
Assign the `TradingViewCustomWidgetSettings` object on the `window`:

```html
<script>
	window.TradingViewCustomWidgetSettings = {
		'symbol-url':
			'https://example.com/stocks?symbol={tvsymbol}&exchange={tvexchange}',
	};
</script>
```

This has the same effect as the `<tv-custom-settings>` element. Use whichever
approach is more convenient for your setup. The JavaScript approach can be
useful when you generate the URL template dynamically.

## JavaScript event handler

For full control over navigation — such as routing within a single-page
application or logging clicks — listen for the `tv-link-open` event.

Every widget dispatches this event on itself just before opening a symbol link.
You can call `preventDefault()` to stop the default navigation and handle it
yourself.

### Listening on a single widget

```html
<tv-mini-chart id="chart" symbol="NASDAQ:AAPL"></tv-mini-chart>

<script>
	const widget = document.getElementById('chart');

	widget.addEventListener('tv-link-open', (event) => {
		event.preventDefault(); // Stop the default navigation

		console.log(event.detail.href); // Resolved URL
		console.log(event.detail.context); // { symbol, interval, widget }

		// Navigate your own way
		window.location.href = '/stocks/' + event.detail.context.symbol;
	});
</script>
```

### Listening across all widgets

Because the event bubbles, you can add a single listener on a common ancestor
(such as `document.body`) to handle links from every widget on the page.

```html
<script>
	document.body.addEventListener('tv-link-open', (event) => {
		event.preventDefault();

		const { symbol } = event.detail.context;
		const [exchange, ticker] = symbol.split(':');

		// Example: build a custom URL and open it
		const url = new URL('https://example.com/chart');
		url.searchParams.set('symbol', ticker);
		url.searchParams.set('exchange', exchange);
		window.open(url, '_blank');
	});
</script>

<!-- Both widgets are covered by the single listener above -->
<tv-mini-chart symbol="NASDAQ:AAPL"></tv-mini-chart>
<tv-ticker-tag symbol="NASDAQ:MSFT"></tv-ticker-tag>
```

### Event detail

The `tv-link-open` event is a `CustomEvent` with the following `detail`
properties:

| Property | Type | Description |
| - | - | - |
| `href` | `string` | The fully resolved destination URL |
| `context` | `Record<string, unknown>` | Context values from the widget (see table below) |

The `context` object contains:

| Key | Description | Example |
| - | - | - |
| `symbol` | The full symbol associated with the link | `"NASDAQ:AAPL"` |
| `interval` | The currently selected time interval, when applicable | `"1D"` |
| `widget` | The tag name of the widget that dispatched the event | `"tv-mini-chart"` |

## Combining approaches

You can combine a [URL template](#url-template-on-a-widget) with an
[event handler](#javascript-event-handler). When both are present, the `href` in
the event detail reflects the resolved template URL. This lets you set a default
destination via `symbol-url` while still intercepting specific cases in
JavaScript.

```html
<tv-mini-chart
	symbol="NASDAQ:AAPL"
	symbol-url="https://example.com/stocks/{tvsymbol}"
></tv-mini-chart>

<script>
	const widget = document.querySelector('tv-mini-chart');

	widget.addEventListener('tv-link-open', (event) => {
		// event.detail.href is "https://example.com/stocks/AAPL"
		console.log('Navigating to:', event.detail.href);

		// Let the default navigation proceed (don't call preventDefault)
	});
</script>
```

## Decision guide

| Scenario | Recommended approach |
| - | - |
| Redirect symbol links on a single widget | [URL template on a widget](#url-template-on-a-widget) |
| Redirect symbol links on all widgets to the same URL | [Global URL template](#global-url-template) |
| Navigate within a single-page application | [JavaScript event handler](#javascript-event-handler) |
| Log or track link clicks | [JavaScript event handler](#javascript-event-handler) |
| Dynamically decide the destination based on context | [JavaScript event handler](#javascript-event-handler) |

## Troubleshooting

### Symbol links still open TradingView

Check that the `symbol-url` value is a valid `https://` or `http://` URL and
contains at least one placeholder token. If the URL uses an unsupported protocol
or cannot be parsed, the widget falls back to the default TradingView link.

### Global settings are not picked up

Make sure `<tv-custom-settings>` or the `TradingViewCustomWidgetSettings` script
is present in the page before the widgets initialize. If a widget already has a
`symbol-url` attribute, the widget-level value takes priority.

### `preventDefault()` doesn't stop navigation

Confirm you are listening for the `tv-link-open` event (not `click`) and that
`event.preventDefault()` is called synchronously inside the handler.

---

## Sitemap

- [All documentation pages](https://www.tradingview.com/widget-docs/llms.txt)
- [Full page map with headings](https://www.tradingview.com/widget-docs/docs_map.md)
