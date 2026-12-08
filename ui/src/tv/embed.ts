/**
 * The embed snippet for a mounted widget, as TradingView would write it.
 *
 * Copying it is the point: it lets a widget that works here be pasted into a
 * blog or a wiki without reverse-engineering which attributes the pane set.
 */

import type { TvWidget } from './catalog'
import { componentAttributes } from './mount'

const COMPONENT_HOST = 'https://www.tradingview-widget.com/w/en/'
const LEGACY_HOST = 'https://s3.tradingview.com/external-embedding/embed-widget-'

function attributeText(attributes: Record<string, string>): string {
  const lines = Object.entries(attributes).map(([name, value]) =>
    value === '' ? `\t${name}` : `\t${name}="${value.replace(/"/g, '&quot;')}"`,
  )
  return lines.join('\n')
}

export function embedSnippet(
  widget: TvWidget,
  format: 'component' | 'frame',
  config: Record<string, unknown>,
): string {
  if (format === 'component' && widget.tag) {
    const attributes = attributeText(componentAttributes(config))
    return [
      `<!-- ${widget.title} — TradingView Widget BEGIN -->`,
      `<script type="module" src="${COMPONENT_HOST}${widget.tag}.js"></script>`,
      '',
      `<${widget.tag}`,
      attributes,
      `></${widget.tag}>`,
      '<!-- TradingView Widget END -->',
    ].join('\n')
  }

  if (widget.frameUrl) {
    const src = widget.frameUrl(config)
    return [
      `<!-- ${widget.title} — TradingView Widget BEGIN -->`,
      `<iframe src="${src}"`,
      '\tstyle="width:100%;height:100%;border:0"',
      `\ttitle="${widget.title} by TradingView"`,
      '\treferrerpolicy="no-referrer"',
      '></iframe>',
      '<!-- TradingView Widget END -->',
    ].join('\n')
  }

  return [
    `<!-- ${widget.title} — TradingView Widget BEGIN -->`,
    '<div class="tradingview-widget-container">',
    '  <div class="tradingview-widget-container__widget"></div>',
    `  <script type="text/javascript" src="${LEGACY_HOST}${widget.embed}.js" async>`,
    JSON.stringify(config, null, 2)
      .split('\n')
      .map((line) => `  ${line}`)
      .join('\n'),
    '  </script>',
    '</div>',
    '<!-- TradingView Widget END -->',
  ].join('\n')
}
