/**
 * Mounts a TradingView widget into a plain DOM node.
 *
 * Two shapes, both documented in `docs/tradingview-widgets/md/widget-formats.md`:
 *
 * - **Web Component** — pull the widget's ES module from
 *   `www.tradingview-widget.com`, then place a `<tv-*>` element with attributes.
 *   Attributes update live, so a symbol change is an attribute write rather than
 *   a teardown.
 * - **Legacy iframe** — load `s3.tradingview.com/external-embedding/embed-widget-*.js`
 *   with the widget's JSON config as the script body, exactly as their snippet
 *   does. The loader injects the iframe itself.
 *
 * Both are third-party. Nothing here reads widget state back out: the surface is
 * research only, so a failure shows a line rather than escalating.
 */

import type { TvWidget } from './catalog'

const COMPONENT_HOST = 'https://www.tradingview-widget.com/w/en/'
const LEGACY_HOST = 'https://s3.tradingview.com/external-embedding/embed-widget-'

/** How long we wait for a widget to prove it rendered before saying so. */
const READY_TIMEOUT_MS = 12_000

/** One module import per tag, shared by every instance and every remount. */
const modules = new Map<string, Promise<unknown>>()

function camelToKebab(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
}

/**
 * Attributes for a Web Component: arrays become comma lists (the form their docs
 * use for `symbols`), `true` becomes an empty attribute, `false` disappears —
 * HTML presence semantics, which is how their boolean options read.
 */
export function componentAttributes(config: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(config)) {
    if (value === undefined || value === null || value === false || value === '') continue
    const name = camelToKebab(key)
    if (value === true) out[name] = ''
    else if (Array.isArray(value)) out[name] = value.join(',')
    else out[name] = String(value)
  }
  return out
}

function loadComponent(tag: string): Promise<unknown> {
  let pending = modules.get(tag)
  if (pending) return pending
  const url = `${COMPONENT_HOST}${tag}.js`
  pending = import(/* @vite-ignore */ url).catch((error: unknown) => {
    // A blocked or offline load must be retryable: drop the cached rejection.
    modules.delete(tag)
    throw error
  })
  modules.set(tag, pending)
  return pending
}

export interface TvMount {
  /** Resolves once the widget is on screen, rejects on timeout or a bad load. */
  ready: Promise<void>
  destroy(): void
}

export interface MountOptions {
  host: HTMLElement
  widget: TvWidget
  format: 'component' | 'frame'
  config: Record<string, unknown>
}

/** A ready promise that gives up after a while, so a blank frame never sticks. */
function withTimeout(message: string) {
  let succeed = () => {}
  let fail = (_: Error) => {}
  const ready = new Promise<void>((resolve, reject) => {
    succeed = resolve
    fail = reject
  })
  const timer = window.setTimeout(() => fail(new Error(message)), READY_TIMEOUT_MS)
  return {
    ready,
    done: () => {
      window.clearTimeout(timer)
      succeed()
    },
    fail: (error: Error) => {
      window.clearTimeout(timer)
      fail(error)
    },
    stop: () => window.clearTimeout(timer),
  }
}

/** Mount a widget, replacing whatever the host held. */
export function mountTv({ host, widget, format, config }: MountOptions): TvMount {
  host.replaceChildren()

  const gate = withTimeout(`${widget.title} did not load`)
  const { ready, done } = gate

  if (format === 'component' && widget.tag) {
    const tag = widget.tag

    const element = document.createElement(tag)
    for (const [name, value] of Object.entries(componentAttributes(config))) {
      element.setAttribute(name, value)
    }
    host.appendChild(element)

    loadComponent(tag)
      .then(() => customElements.whenDefined(tag))
      .then(() => {
        // `whenDefined` resolves as the definition lands; the element upgrades on
        // the next frame, so that is when it is really on screen.
        requestAnimationFrame(done)
      })
      .catch((error: unknown) => {
        // A blocked module is known now, not in twelve seconds: fail at once so
        // the frame fallback can take over.
        gate.fail(error instanceof Error ? error : new Error(`${widget.title} did not load`))
      })

    return {
      ready,
      destroy() {
        gate.stop()
        element.remove()
        host.replaceChildren()
      },
    }
  }

  /* Legacy iframe: the snippet structure their loader looks for. */

  // Their URL form of the iframe, where one exists: the widget's own page loads
  // in a frame we never touch, and no loader script runs here.
  if (widget.frameUrl) {
    const frame = document.createElement('iframe')
    frame.className = 'tv__iframe'
    frame.src = widget.frameUrl(config)
    frame.title = `${widget.title} by TradingView`
    frame.allow = 'clipboard-write'
    frame.referrerPolicy = 'no-referrer'
    frame.addEventListener('load', done, { once: true })
    host.appendChild(frame)

    return {
      ready,
      destroy() {
        gate.stop()
        frame.remove()
        host.replaceChildren()
      },
    }
  }

  const container = document.createElement('div')
  container.className = 'tradingview-widget-container'
  const inner = document.createElement('div')
  inner.className = 'tradingview-widget-container__widget'
  container.appendChild(inner)

  const script = document.createElement('script')
  script.src = `${LEGACY_HOST}${widget.embed}.js`
  script.async = true
  script.textContent = JSON.stringify(config)
  container.appendChild(script)
  host.appendChild(container)

  // The loader swaps in an iframe; that is the only signal we get from a
  // third-party document we cannot read.
  const observer = new MutationObserver(() => {
    if (container.querySelector('iframe')) done()
  })
  observer.observe(container, { childList: true, subtree: true })

  return {
    ready,
    destroy() {
      gate.stop()
      observer.disconnect()
      host.replaceChildren()
    },
  }
}

/**
 * Take a symbol click away from the widget.
 *
 * Every Web Component fires `tv-link-open` just before navigating, with the
 * resolved URL and a `context.symbol`. Without this the webview would leave the
 * terminal; with it, the click can drive the terminal instead.
 */
export function watchSymbolLinks(
  host: HTMLElement,
  onLink: (href: string, tvSymbol: string | null) => void,
): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ href?: string; context?: { symbol?: string } }>).detail
    const href = detail?.href
    if (!href) return
    event.preventDefault()
    onLink(href, detail?.context?.symbol ?? null)
  }
  host.addEventListener('tv-link-open', handler)
  return () => host.removeEventListener('tv-link-open', handler)
}
