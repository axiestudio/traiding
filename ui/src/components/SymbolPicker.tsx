/**
 * Symbol selector.
 *
 * Clicking shows the liquid names without typing; typing searches the full
 * tradable asset list through the backend. The chart keeps the chosen symbol.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { api, type AssetRow } from '../api'

type PickerRow = AssetRow & { note?: string }

const equity = (symbol: string, note?: string): PickerRow => ({
  symbol,
  exchange: '',
  class: 'us_equity',
  tradable: true,
  fractionable: false,
  shortable: false,
  easy_to_borrow: false,
  note,
})

// Gold is the one commodity Alpaca quotes directly: PAXG is a gold-backed token
// trading 24/7 as a crypto pair, while GLD and IAU are the equity-market ETFs.
const GOLD_ROWS: PickerRow[] = [
  {
    ...equity('PAXG/USD', 'Gold · 24/7'),
    class: 'crypto',
    fractionable: true,
  },
  { ...equity('GLD', 'Gold ETF'), exchange: 'ARCA' },
  { ...equity('IAU', 'Gold ETF'), exchange: 'ARCA' },
]

const ALIASES: Record<string, string> = {
  'PAXG/USD': 'GOLD XAU PAXG',
  GLD: 'GOLD GLD',
  IAU: 'GOLD IAU',
}

const POPULAR: PickerRow[] = [
  ...GOLD_ROWS,
  ...['AAPL', 'NVDA', 'MSFT', 'TSLA', 'SPY', 'QQQ', 'AMZN', 'META', 'GOOGL', 'AMD'].map(
    (symbol) => equity(symbol),
  ),
]

function matchesLocal(row: PickerRow, needle: string): boolean {
  return (
    row.symbol.includes(needle) ||
    (row.note ?? '').toUpperCase().includes(needle) ||
    (ALIASES[row.symbol] ?? '').includes(needle)
  )
}

interface SymbolPickerProps {
  value: string
  onChange: (symbol: string) => void
}

export function SymbolPicker({ value, onChange }: SymbolPickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [assets, setAssets] = useState<AssetRow[]>([])
  const [watched, setWatched] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)

  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)

  const needle = query.trim().toUpperCase()
  const local = needle === '' ? POPULAR : GOLD_ROWS.filter((row) => matchesLocal(row, needle))
  // Watched symbols come first on the empty query: the list someone actually
  // looks at should open with the names they pinned.
  const watchedRows: PickerRow[] = watched.map((symbol) => ({
    ...equity(symbol, 'Watched'),
    class: symbol.includes('/') ? 'crypto' : 'us_equity',
  }))
  const shortlist: PickerRow[] = needle === ''
    ? [
        ...watchedRows,
        ...local.filter((row) => !watched.includes(row.symbol)),
      ]
    : local
  // Local gold aliases stay available even when the equity search has no hit.
  const rows: PickerRow[] =
    needle === ''
      ? shortlist
      : [
          ...shortlist,
          ...assets.filter(
            (asset) => !shortlist.some((row) => row.symbol === asset.symbol),
          ),
        ]

  // The watchlist is small and local; load it when the picker opens, not on
  // every keystroke.
  useEffect(() => {
    if (!open) return
    let cancelled = false
    api
      .getWatchlist()
      .then((list) => {
        if (!cancelled) setWatched(list)
      })
      .catch(() => {
        if (!cancelled) setWatched([])
      })
    return () => {
      cancelled = true
    }
  }, [open])

  // Fetch when the query changes. The empty query is the static shortlist, so
  // opening the picker never waits on a network round trip.
  useEffect(() => {
    if (!open || query.trim() === '') return

    let cancelled = false
    const needle = query.trim().toUpperCase()
    setLoading(true)
    const timer = window.setTimeout(() => {
      api
        .listAssets(needle, 25)
        .then((page) => {
          if (!cancelled) {
            setAssets(page.assets.filter((asset) => asset.tradable))
            setActive(0)
          }
        })
        .catch(() => {
          if (!cancelled) setAssets([])
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 140)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, query])

  useEffect(() => {
    if (!open) return
    searchRef.current?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  function close(focus = true) {
    setOpen(false)
    setQuery('')
    if (focus) triggerRef.current?.focus()
  }

  function choose(symbol: string) {
    if (symbol !== value) onChange(symbol)
    close()
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => Math.min(index + 1, rows.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows[active]
      if (row) choose(row.symbol)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  return (
    <div className="symbol-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="symbol-picker__trigger"
        data-symbol-picker
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Symbol ${value}`}
        onClick={() => setOpen((isOpen) => !isOpen)}
      >
        <span className="symbol-picker__value">{value}</span>
        <span className="symbol-picker__chevron" aria-hidden="true" />
      </button>

      {open ? (
        <div className="symbol-picker__menu">
          <input
            ref={searchRef}
            type="search"
            className="symbol-picker__search"
            placeholder="Search symbol"
            aria-label="Search symbol"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
            }}
            onKeyDown={onSearchKeyDown}
          />
          <div className="symbol-picker__list" role="listbox" aria-label="Symbols">
            {rows.map((asset, index) => (
              <button
                key={asset.symbol}
                type="button"
                role="option"
                aria-selected={asset.symbol === value}
                className={`symbol-picker__option${index === active ? ' is-active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(asset.symbol)}
              >
                <span className="symbol-picker__symbol">{asset.symbol}</span>
                {(asset.note ?? asset.exchange) ? (
                  <span className="symbol-picker__meta">{asset.note ?? asset.exchange}</span>
                ) : null}
              </button>
            ))}
            {!loading && query.trim() !== '' && rows.length === 0 ? (
              <p className="symbol-picker__empty">No match</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
