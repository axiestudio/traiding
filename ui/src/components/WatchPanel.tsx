/**
 * Watch strip: the symbols a person keeps an eye on, with a snapshot each, and
 * the price alerts attached to those names.
 *
 * One request per class on the Rust side (`/v2/stocks/snapshots` and the crypto
 * equivalent), refreshed only while this tab is visible. A row click loads the
 * chart; nothing here can place an order.
 */

import { useEffect, useRef, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { Selector } from '@astryxdesign/core/Selector'

import { api, apiError, fmtNum, signed } from '../api'
import type { Alert, WatchRow } from '../api'

const REFRESH_MS = 20_000

const DIRECTIONS = [
  { value: 'above', label: 'Above' },
  { value: 'below', label: 'Below' },
]

interface WatchPanelProps {
  /** The symbol the chart is showing, so it can be pinned in one click. */
  symbol: string
  onSelect: (symbol: string) => void
}

export function WatchPanel({ symbol, onSelect }: WatchPanelProps) {
  const [symbols, setSymbols] = useState<string[]>([])
  const [rows, setRows] = useState<WatchRow[]>([])
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [direction, setDirection] = useState<'above' | 'below'>('above')
  const [alertPrice, setAlertPrice] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [alertBusy, setAlertBusy] = useState(false)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function loadRows(list: string[]) {
      if (list.length === 0) {
        setRows([])
        return
      }
      try {
        const next = await api.watchlistQuotes()
        if (!cancelled) {
          setRows(next)
          setError('')
        }
      } catch (err) {
        if (!cancelled) setError(apiError(err))
      }
    }

    async function loadAlerts() {
      try {
        const next = await api.listAlerts()
        if (!cancelled) setAlerts(next)
      } catch {
        // Alerts need the database; without it the block simply stays empty.
      }
    }

    api
      .getWatchlist()
      .then((list) => {
        if (cancelled) return
        setSymbols(list)
        void loadRows(list)
      })
      .catch((err) => {
        if (!cancelled) setError(apiError(err))
      })
    void loadAlerts()

    const timer = window.setInterval(() => {
      if (document.hidden) return
      void api
        .getWatchlist()
        .then((list) => {
          if (cancelled) return
          setSymbols(list)
          return loadRows(list)
        })
        .catch(() => undefined)
      void loadAlerts()
    }, REFRESH_MS)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  async function add() {
    setBusy(true)
    try {
      const list = await api.addWatch(symbol)
      setSymbols(list)
      setRows(await api.watchlistQuotes())
      setError('')
    } catch (err) {
      setError(apiError(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove(target: string) {
    setBusy(true)
    try {
      setSymbols(await api.removeWatch(target))
      setRows((prev) => prev.filter((row) => row.symbol !== target))
      setError('')
    } catch (err) {
      setError(apiError(err))
    } finally {
      setBusy(false)
    }
  }

  async function addAlert() {
    if (!alertPrice || alertPrice <= 0) {
      setError('Enter an alert price.')
      return
    }
    setAlertBusy(true)
    try {
      setAlerts(await api.addAlert(symbol, direction, alertPrice))
      setAlertPrice(null)
      setError('')
    } catch (err) {
      setError(apiError(err))
    } finally {
      setAlertBusy(false)
    }
  }

  async function removeAlert(id: number) {
    setAlertBusy(true)
    try {
      setAlerts(await api.removeAlert(id))
      setError('')
    } catch (err) {
      setError(apiError(err))
    } finally {
      setAlertBusy(false)
    }
  }

  /** Drag a watch row to a new slot and persist the order. */
  async function move(from: number, to: number) {
    if (from === to) return
    const next = [...symbols]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    setSymbols(next)
    try {
      setSymbols(await api.reorderWatch(next))
      setError('')
    } catch (err) {
      setError(apiError(err))
    }
  }

  const pinned = symbols.includes(symbol)

  return (
    <div className="watch">
      <div className="watch__head">
        <span className="watch__head-label">
          {symbols.length === 0 ? 'No symbols' : `${symbols.length} symbols`}
        </span>
        <Button
          label={pinned ? `${symbol} pinned` : `Add ${symbol}`}
          variant="ghost"
          size="sm"
          isDisabled={busy || pinned}
          onClick={add}
        />
      </div>

      {symbols.length > 0 ? (
        <table className="watch__table">
          <thead>
            <tr>
              <th scope="col">Symbol</th>
              <th scope="col" className="cell-num">
                Last
              </th>
              <th scope="col" className="cell-num">
                Change
              </th>
              <th scope="col" aria-label="Remove" />
            </tr>
          </thead>
          <tbody>
            {symbols.map((entry, index) => {
              const row = rows.find((candidate) => candidate.symbol === entry)
              const change = row?.changePct ?? null
              const tone = change === null || change === 0 ? 'flat' : change > 0 ? 'up' : 'down'
              return (
                <tr
                  key={entry}
                  draggable
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null) void move(dragIndex, index)
                    setDragIndex(null)
                  }}
                  onDragEnd={() => setDragIndex(null)}
                  className={[
                    'watch__row',
                    entry === symbol ? 'watch__row--active' : '',
                    dragIndex === index ? 'watch__row--dragging' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <th scope="row">
                    <span className="watch__grip" aria-hidden="true" title="Drag to reorder">
                      ⠿
                    </span>
                    <button
                      type="button"
                      className="watch__symbol"
                      onClick={() => onSelect(entry)}
                      title={`Load ${entry}`}
                    >
                      {entry}
                    </button>
                  </th>
                  <td className="cell-num">{row?.price ? fmtNum(row.price) : '—'}</td>
                  <td className={`cell-num ${tone}`}>
                    {change === null ? '—' : `${signed(change)}%`}
                  </td>
                  <td className="watch__actions">
                    <Button
                      label={`Remove ${entry}`}
                      variant="ghost"
                      size="sm"
                      isDisabled={busy}
                      onClick={() => remove(entry)}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : null}

      <div className="alerts">
        <div className="alerts__head">
          <span className="alerts__title">Alerts</span>
          <span className="alerts__target">{symbol}</span>
        </div>
        <div className="alerts__add">
          <Selector
            label="Fires"
            options={DIRECTIONS}
            value={direction}
            onChange={(value) => setDirection(value === 'below' ? 'below' : 'above')}
            isDisabled={alertBusy}
          />
          <NumberInput
            label="Price"
            value={alertPrice}
            onChange={setAlertPrice}
            min={0}
            step={0.01}
            placeholder="0.00"
            units="$"
            isDisabled={alertBusy}
          />
          <Button
            label="Add"
            variant="secondary"
            size="sm"
            isLoading={alertBusy}
            isDisabled={alertBusy}
            onClick={addAlert}
          />
        </div>

        {alerts.length > 0 ? (
          <div className="alerts__list">
            {alerts.map((alert) => {
              const fired = alert.triggeredAt != null
              return (
                <div className={fired ? 'alerts__row alerts__row--fired' : 'alerts__row'} key={alert.id}>
                  <span className="alerts__symbol">{alert.symbol}</span>
                  <span className="alerts__cond">
                    {alert.direction} {fmtNum(alert.price)}
                  </span>
                  <span className={`alerts__state cell-num ${fired ? 'up' : 'flat'}`}>
                    {fired && alert.triggeredPrice != null
                      ? `hit ${fmtNum(alert.triggeredPrice)}`
                      : 'watching'}
                  </span>
                  <button
                    type="button"
                    className="alerts__remove"
                    onClick={() => removeAlert(alert.id)}
                    disabled={alertBusy}
                    aria-label={`Remove alert ${alert.symbol} ${alert.direction} ${alert.price}`}
                  >
                    ×
                  </button>
                </div>
              )
            })}
          </div>
        ) : null}
      </div>

      {error ? <div className="watch__error">{error}</div> : null}
    </div>
  )
}
