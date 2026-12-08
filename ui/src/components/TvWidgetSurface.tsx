/**
 * One TradingView widget, mounted into a host node.
 *
 * Mounting is imperative because the widget is not React: the Web Component is a
 * custom element and the legacy one is a script that injects an iframe. The
 * effect owns the lifecycle, and the Web Component path updates attributes in
 * place — that is the format's advantage and the reason a symbol change does not
 * flash the frame.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'

import type { TvWidget as Widget } from '../tv/catalog'
import { componentAttributes, mountTv, watchSymbolLinks } from '../tv/mount'

type Phase = 'loading' | 'ready' | 'error'

interface TvWidgetProps {
  widget: Widget
  format: 'component' | 'frame'
  config: Record<string, unknown>
  onOpenExternal: (url: string) => void
  /** The format actually mounted, which a fallback can change. */
  onMountedFormat?: (format: 'component' | 'frame') => void
  /** A symbol click: return true when the app handled it. */
  onSymbolLink?: (tvSymbol: string | null) => boolean
}

export function TvWidgetSurface({
  widget,
  format,
  config,
  onOpenExternal,
  onMountedFormat,
  onSymbolLink,
}: TvWidgetProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [attempt, setAttempt] = useState(0)
  // A blocked or stale Web Component module falls back to the widget's legacy
  // embed rather than leaving an empty box. TradingView's own docs treat the two
  // as the same widget, so the fallback is invisible to the user.
  const [fellBack, setFellBack] = useState(false)

  const mounted = format === 'component' && fellBack && widget.embed ? 'frame' : format
  const canFallBack = format === 'component' && Boolean(widget.embed) && !fellBack

  const retry = useCallback(() => {
    setFellBack(false)
    setPhase('loading')
    setAttempt((value) => value + 1)
  }, [])

  // Start over when the widget or the requested format changes.
  useEffect(() => {
    setFellBack(false)
  }, [widget, format])

  // A legacy embed cannot be reconfigured in place, so its config is part of the
  // mount identity. A Web Component is reconfigured by the effect below.
  const remountKey = mounted === 'frame' ? JSON.stringify(config) : ''

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    setPhase('loading')

    const mount = mountTv({ host, widget, format: mounted, config })
    let live = true
    const stopLinks = watchSymbolLinks(host, (href, linkSymbol) => {
      // The terminal is the better destination when it can trade the symbol;
      // anything else (an index, a future, a foreign listing) leaves the app.
      if (!onSymbolLink?.(linkSymbol)) onOpenExternal(href)
    })
    onMountedFormat?.(mounted)

    mount.ready.then(
      () => {
        if (live) setPhase('ready')
      },
      () => {
        if (!live) return
        if (canFallBack) setFellBack(true)
        else setPhase('error')
      },
    )

    return () => {
      live = false
      stopLinks()
      mount.destroy()
    }
    // `config` is intentionally absent for the component format: attributes are
    // written by the next effect instead of remounting the element.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widget, mounted, remountKey, attempt, onOpenExternal, canFallBack, onMountedFormat, onSymbolLink])

  useEffect(() => {
    const host = hostRef.current
    if (!host || mounted !== 'component') return
    const element = host.firstElementChild
    if (!element) return

    const next = componentAttributes(config)
    for (const name of element.getAttributeNames()) {
      if (!(name in next)) element.removeAttribute(name)
    }
    for (const [name, value] of Object.entries(next)) {
      if (element.getAttribute(name) !== value) element.setAttribute(name, value)
    }
  }, [config, mounted, attempt])

  return (
    <div className="tv__stage">
      <div className="tv__host" ref={hostRef} aria-busy={phase === 'loading'} />
      {phase === 'loading' ? <div className="tv__note">loading…</div> : null}
      {phase === 'error' ? (
        <div className="tv__note tv__note--error" role="status">
          <span>{widget.title} offline</span>
          <Button label="Retry" variant="ghost" size="sm" onClick={retry} />
        </div>
      ) : null}
    </div>
  )
}
