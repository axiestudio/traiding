# TradingView widget docs, vendored

The complete TradingView widget documentation, downloaded so the catalogue in
`ui/src/tv/catalog.ts` can be checked against its source without a network call.

| Path | What it is |
| --- | --- |
| `llms.txt` | Their index of every page, one line each |
| `docs_map.md` | The same tree with every page's headings |
| `md/` | Every page as Markdown, at the same paths as the site |
| `urls.txt` | The 120 URLs `md/` was fetched from |

Retrieved 2026-11-13 (their `Last updated` stamp). To refresh:

```bash
cd docs/tradingview-widgets
curl -sL --compressed https://www.tradingview.com/widget-docs/llms.txt -o llms.txt
curl -sL --compressed https://www.tradingview.com/widget-docs/docs_map.md -o docs_map.md
grep -ohE 'https://www\.tradingview\.com/widget-docs[^) ]*\.md' docs_map.md llms.txt \
  | sort -u > urls.txt
while read -r u; do
  rel="${u#https://www.tradingview.com/widget-docs/}"
  mkdir -p "md/$(dirname "$rel")"
  curl -sL --compressed "$u" -o "md/$rel"
done < urls.txt
```

`--compressed` is not optional: the site serves gzip whether or not you ask.

## Where the useful detail lives

The per-widget pages are short — they point at a browser-only constructor for
the option reference. The parts that describe behaviour are:

- `md/widget-formats.md` — Web Component against iframe, and why choose each.
- `md/tutorials/web-components/*.md` — element setup, container sizing, the
  `--tv-widget-*` CSS tokens, `::part` selectors, and the `symbol-url` /
  `tv-link-open` link contract.
- `md/widgets/**/demos/*.md` — real embed configs, which is where the actual
  option names (`colorTheme`, `blockSize`, `symbolsGroups`, …) come from.
- `md/accessibility.md` and `md/faq/many-widgets.md` — the two constraints worth
  remembering when several widgets share a page.

## Which of these the app uses

`ui/src/tv/catalog.ts` holds one entry per widget page, each with the Web
Component tag and the legacy iframe loader where TradingView publishes them.
`specs/06-chart-tradingview.md` records the embed decision and the CSP it needs.
