/**
 * The TradingView surface: one widget, set up.
 *
 * Two things on the surface — which widget, and its settings — and one action in
 * the footer, `Copy`. Everything else is behind `Options`: the format switch and
 * the locale are configuration, not decisions, and a research pane does not get
 * to spend its first row on them.
 *
 * Settings live in `TvPrefs`, which the app shell persists. The pane owns only
 * whether its panel is open.
 */

import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { DropdownMenu, type DropdownMenuOption } from '@astryxdesign/core/DropdownMenu'
import { Selector } from '@astryxdesign/core/Selector'
import { useToast } from '@astryxdesign/core/Toast'

import {
  TV_CATEGORIES,
  TV_WIDGETS,
  buildConfig,
  resolveFormat,
  tvWidgetById,
  type TvFormat,
} from '../tv/catalog'
import { embedSnippet } from '../tv/embed'
import type { TvPrefs } from '../tv/prefs'
import { TV_REFERENCE_SYMBOLS, alpacaSymbol, tvSymbol } from '../tv/symbol'
import { TvControls } from './TvControls'
import { TvWidgetSurface } from './TvWidgetSurface'

const DOCS = 'https://www.tradingview.com/widget-docs/'

const FORMATS = [
  { value: 'auto', label: 'Auto' },
  { value: 'component', label: 'Component' },
  { value: 'frame', label: 'Iframe' },
]

interface TvPaneProps {
  /** Alpaca symbol; mapped to a TradingView one unless the user typed one. */
  symbol: string
  /** TradingView interval the app's range implies: `5`, `60`, `D`, `W`. */
  interval: string
  prefs: TvPrefs
  onPrefsChange: (prefs: TvPrefs) => void
  /** A symbol click inside a widget can drive the terminal instead of a browser. */
  onSymbolChange: (symbol: string) => void
  onOpenExternal: (url: string) => void
}

/** The picker, grouped exactly like TradingView's own widget docs. */
function pickerItems(current: string, onPick: (id: string) => void): DropdownMenuOption[] {
  return TV_CATEGORIES.map((category) => ({
    type: 'section' as const,
    id: category.id,
    title: category.label,
    items: TV_WIDGETS.filter((widget) => widget.category === category.id).map((widget) => ({
      id: widget.id,
      label: widget.title,
      endContent: widget.id === current ? '•' : undefined,
      onClick: () => onPick(widget.id),
    })),
  }))
}

export function TvPane({
  symbol,
  interval,
  prefs,
  onPrefsChange,
  onSymbolChange,
  onOpenExternal,
}: TvPaneProps) {
  const toast = useToast()
  const panelId = useId()
  const [isOpen, setIsOpen] = useState(false)

  const widget = tvWidgetById(prefs.widget) ?? TV_WIDGETS[0]
  const wanted = resolveFormat(widget, prefs.format)
  // What is on screen can differ from what was asked for: a blocked component
  // falls back to the widget's iframe. Copy has to follow the screen, not the
  // request, or the snippet it hands over is not the one that works.
  const [mounted, setMounted] = useState<'component' | 'frame'>(wanted)
  useEffect(() => setMounted(wanted), [wanted])

  const values = prefs.values
  const mappedSymbol = tvSymbol(symbol)

  const ctx = useMemo(() => {
    const typed = (values.symbol ?? '').trim().toUpperCase()
    const listed = (values.symbols ?? '')
      .split(',')
      .map((entry) => entry.trim().toUpperCase())
      .filter(Boolean)
    return {
      symbol: typed || mappedSymbol,
      symbols: listed.length > 0 ? listed : [mappedSymbol, ...TV_REFERENCE_SYMBOLS],
      interval: values.interval ?? interval,
      theme: values.theme === 'light' ? ('light' as const) : ('dark' as const),
      transparent: values.transparent === 'true',
      locale: values.locale ?? 'en',
    }
  }, [values, mappedSymbol, interval])

  const config = useMemo(
    () => buildConfig(widget, mounted, ctx, values),
    [widget, mounted, ctx, values],
  )

  // Escape closes the panel, like every other layer in the app.
  useEffect(() => {
    if (!isOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isOpen])

  const setValue = useCallback(
    (key: string, value: string) => {
      const next = { ...values }
      if (value.trim() === '') delete next[key]
      else next[key] = value
      onPrefsChange({ ...prefs, values: next })
    },
    [values, prefs, onPrefsChange],
  )

  const reset = useCallback(() => {
    const next = { ...values }
    for (const option of widget.options ?? []) delete next[option.key]
    onPrefsChange({ ...prefs, values: next })
  }, [values, widget, prefs, onPrefsChange])

  const pick = useCallback(
    (id: string) => onPrefsChange({ ...prefs, widget: id }),
    [prefs, onPrefsChange],
  )

  /**
   * A symbol click inside the widget: switch the terminal when Alpaca trades it,
   * otherwise let it fall through to the browser. Returns true when handled.
   */
  const followSymbol = useCallback(
    (tvSymbolName: string | null) => {
      if (values.links === 'browser' || !tvSymbolName) return false
      const mapped = alpacaSymbol(tvSymbolName)
      if (!mapped) return false
      onSymbolChange(mapped)
      return true
    },
    [values.links, onSymbolChange],
  )

  const copy = useCallback(() => {
    const snippet = embedSnippet(widget, mounted, config)
    void navigator.clipboard
      .writeText(snippet)
      .then(() => toast({ body: 'Snippet copied', isAutoHide: true }))
      .catch(() => toast({ body: 'Clipboard blocked', type: 'error', isAutoHide: true }))
  }, [widget, mounted, config, toast])

  const docUrl = `${DOCS}${widget.doc.replace(/\.md$/, '/')}`
  // Their canonical symbol page keeps the exchange: `NASDAQ-AAPL`, not `AAPL`,
  // which would land on whatever listing their search prefers.
  const symbolPage = ctx.symbol.replace(':', '-')

  return (
    <div className="tv">
      <div className="tv__head">
        <DropdownMenu
          button={{ label: widget.title, variant: 'ghost', size: 'sm' }}
          items={pickerItems(widget.id, pick)}
          menuWidth={280}
          menuMaxHeight={560}
        />
        <div className="tv__head-end">
          <Button
            label="Widget by TradingView"
            variant="ghost"
            size="sm"
            onClick={() => onOpenExternal('https://www.tradingview.com/')}
          />
          <Button
            label="Options"
            variant={isOpen ? 'secondary' : 'ghost'}
            size="sm"
            aria-expanded={isOpen}
            aria-controls={panelId}
            onClick={() => setIsOpen((open) => !open)}
          />
        </div>

        {/* A panel over the widget, not a layout row: their chart stops painting
            below about 250 px, so the widget keeps every pixel. */}
        {isOpen ? (
          <div className="tv__options" id={panelId}>
            <Selector
              label="Format"
              options={FORMATS}
              value={prefs.format}
              onChange={(value) => onPrefsChange({ ...prefs, format: value as TvFormat })}
              size="sm"
            />
            <TvControls
              widget={widget}
              config={config}
              values={values}
              mappedSymbol={mappedSymbol}
              derivedInterval={interval}
              onChange={setValue}
            />
            <div className="tv__options-end">
              <Button label="Copy" variant="ghost" size="sm" onClick={copy} />
              <Button
                label="Open"
                variant="ghost"
                size="sm"
                onClick={() => onOpenExternal(`https://www.tradingview.com/symbols/${symbolPage}/`)}
              />
              <Button
                label="Docs"
                variant="ghost"
                size="sm"
                onClick={() => onOpenExternal(docUrl)}
              />
              <span className="tv__options-gap" />
              <Button label="Reset" variant="ghost" size="sm" onClick={reset} />
            </div>
          </div>
        ) : null}
      </div>

      <TvWidgetSurface
        widget={widget}
        format={wanted}
        config={config}
        onOpenExternal={onOpenExternal}
        onMountedFormat={setMounted}
        onSymbolLink={followSymbol}
      />
    </div>
  )
}
