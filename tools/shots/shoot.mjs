#!/usr/bin/env node
/**
 * Screenshot the UI at the two sizes that matter (1440×900 and 1080×720), with
 * optional clicks along the way. Zero dependencies: it speaks CDP over Node's
 * built-in WebSocket, so there is nothing to install and no browser bundled.
 *
 *   1. serve the UI with the mock Tauri installed:
 *        npm --prefix ui run dev
 *   1. start a Chrome that exposes CDP:
 *        google-chrome --headless=new --remote-debugging-port=9222 \
 *          --user-data-dir=/tmp/chrome-shots about:blank &
 *   2. capture:
 *        node tools/shots/shoot.ts --mock live --out tmp/shots/after
 *        node tools/shots/shoot.ts --mock live --click Backtest --click Manual \
 *          --click Buy --out tmp/shots/replay
 *
 * Flags
 *   --mock <state>     `live`, `connect`, `empty`; appends ?mock=<state>
 *   --url <url>        a page instead of the mock base
 *   --click <label>    click the first visible element with exactly this text
 *                      (repeatable, in order)
 *   --width/--height   viewports, default 1440,1080 / 900,720
 *   --out <prefix>     output prefix, default tmp/shots/traiding
 *   --wait <ms>        settle time after load, default 2400
 *   --after <ms>       pause after the last click before the screenshot, default 900
 *   --theme <scheme>   dark (default) or light
 *   --scrollbottom <sel>  scroll this element to its bottom before the shot
 *   --port <n>         CDP port, default 9222
 *
 * The output is a PNG per viewport, named `<prefix>-<width>.png`.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

function flags(argv) {
  const map = new Map()
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]
    if (!key?.startsWith('--')) continue
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) {
      map.set(key.slice(2), [...(map.get(key.slice(2)) ?? []), 'true'])
      continue
    }
    map.set(key.slice(2), [...(map.get(key.slice(2)) ?? []), value])
    i += 1
  }
  return map
}

const opts = flags(process.argv.slice(2))
const base = 'http://localhost:1420'
const mock = opts.get('mock')?.[0]
const url = opts.get('url')?.[0] ?? (mock ? `${base}/?mock=${mock}` : base)
const clicks = opts.get('click') ?? []
const out = opts.get('out')?.[0] ?? 'tmp/shots/traiding'
const widths = (opts.get('width') ?? ['1440', '1080']).map(Number)
const heights = (opts.get('height') ?? ['900', '720']).map(Number)
const settle = Number(opts.get('wait')?.[0] ?? 2400)
const after = Number(opts.get('after')?.[0] ?? 900)
const theme = opts.get('theme')?.[0] ?? 'dark'
const port = Number(opts.get('port')?.[0] ?? 9222)

async function cdp(url, width, height) {
  const target = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, {
    method: 'PUT',
  }).then((res) => res.json())

  const socket = new WebSocket(target.webSocketDebuggerUrl)
  let id = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    const resolve = pending.get(message.id)
    if (resolve) {
      pending.delete(message.id)
      resolve(message)
    }
  })
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }))

  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const next = ++id
      pending.set(next, resolve)
      socket.send(JSON.stringify({ id: next, method, params }))
    })

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 600,
  })
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: theme }],
  })
  await send('Page.navigate', { url })
  await new Promise((resolve) => setTimeout(resolve, settle))

  for (const label of clicks) {
    const expression = `(() => {
      const all = [...document.querySelectorAll('button,[role="radio"],[role="tab"],label,span,div')]
        .filter((el) => el.textContent.trim() === ${JSON.stringify(label)});
      const hit = all
        .map((el) => el.closest('button,[role="radio"],label') ?? el)
        .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4 })[0];
      if (!hit) return null;
      hit.scrollIntoView({ block: 'center' });
      // The real mouse event below is the click; calling hit.click() here too
      // would fire every click twice.
      const r = hit.getBoundingClientRect();
      return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
    })()`
    const found = await send('Runtime.evaluate', { expression, returnByValue: true })
    const point = found.result?.result?.value
    if (!Array.isArray(point)) {
      console.warn(`  click "${label}" not found`)
      continue
    }
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: point[0], y: point[1], button: 'left', clickCount: 1 })
    }
    await new Promise((resolve) => setTimeout(resolve, 900))
  }

  if (clicks.length > 0) {
    await new Promise((resolve) => setTimeout(resolve, after))
  }

  const scrollSel = opts.get('scrollbottom')?.[0]
  if (scrollSel) {
    await send('Runtime.evaluate', {
      expression: `(() => { const el = document.querySelector(${JSON.stringify(scrollSel)}); if (!el) return 'none'; el.scrollTop = el.scrollHeight; return 'ok' })()`,
      returnByValue: true,
    })
    await new Promise((resolve) => setTimeout(resolve, 400))
  }

  const shot = await send('Page.captureScreenshot', { format: 'png' })
  socket.close()
  return Buffer.from(shot.result.data, 'base64')
}

let index = 0
for (const width of widths) {
  const height = heights[index] ?? (width < 600 ? 844 : 900)
  index += 1
  try {
    const png = await cdp(url, width, height)
    const file = `${out}-${width}.png`
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, png)
    console.log(`${file}  ${width}×${height}`)
  } catch (err) {
    console.error(`capture failed at ${width}×${height}: ${err.message}`)
    console.error(`is Chrome running with --remote-debugging-port=${port}?`)
    process.exitCode = 1
  }
}
