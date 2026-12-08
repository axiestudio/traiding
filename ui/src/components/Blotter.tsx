/**
 * The blotter: positions and orders over the same lower-left pane.
 *
 * Totals are computed from the same rows the tables render, so the summary can
 * never disagree with the book. A section error is shown instead of an empty
 * state: "No open positions" after a failed request would be a lie.
 */

import { useEffect, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { SegmentedControl } from '@astryxdesign/core/SegmentedControl'
import { SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Tab } from '@astryxdesign/core/TabList'
import { TabList } from '@astryxdesign/core/TabList'

import { fmtMoney, num } from '../api'
import type { Order, Position } from '../api'
import { OPEN_STATUSES, OrdersTable } from './OrdersTable'
import { PositionsTable } from './PositionsTable'
import { WatchPanel } from './WatchPanel'

export type BlotterTab = 'positions' | 'orders' | 'watch'
type OrderFilter = 'all' | 'open'

interface BlotterProps {
  tab: BlotterTab
  onTabChange: (tab: BlotterTab) => void
  positions: Position[]
  orders: Order[]
  positionsError?: string | null
  ordersError?: string | null
  onClosePosition: (symbol: string) => void
  onCancelOrder: (id: string) => void
  closingSymbol: string | null
  cancelingId: string | null
  /** The chart's symbol, so the watch tab can pin it in one click. */
  symbol: string
  onWatchSelect: (symbol: string) => void
  /** Account equity, so the summary can show invested as a share of it. */
  equity: number | null
  /** Close every open position at market. */
  onFlatten: () => void
  flattening: boolean
}

function tone(value: number | null): string {
  return value === null || value === 0 ? 'flat' : value > 0 ? 'up' : 'down'
}

export function Blotter({
  tab,
  onTabChange,
  positions,
  orders,
  positionsError,
  ordersError,
  onClosePosition,
  onCancelOrder,
  closingSymbol,
  cancelingId,
  symbol: chartSymbol,
  onWatchSelect,
  equity,
  onFlatten,
  flattening,
}: BlotterProps) {
  const [orderFilter, setOrderFilter] = useState<OrderFilter>('all')
  const [confirmFlatten, setConfirmFlatten] = useState(false)

  // A Flatten confirm expires on its own, so a stray first click cannot arm a
  // liquidation minutes later.
  useEffect(() => {
    if (!confirmFlatten) return
    const timer = window.setTimeout(() => setConfirmFlatten(false), 3000)
    return () => window.clearTimeout(timer)
  }, [confirmFlatten])

  // Arming is tied to the open book: if every position closes, drop the state.
  useEffect(() => {
    if (positions.length === 0) setConfirmFlatten(false)
  }, [positions.length])

  // Alpaca does not guarantee position or order order. A poll that reorders
  // rows under a two-click Close can liquidate the wrong symbol, so pin both
  // lists: positions by symbol, orders newest first.
  const orderedPositions = positions
    .slice()
    .sort((left, right) => left.symbol.localeCompare(right.symbol))
  const orderedOrders = orders.slice().sort((left, right) => {
    const leftTime = Date.parse(left.submitted_at ?? left.created_at ?? '')
    const rightTime = Date.parse(right.submitted_at ?? right.created_at ?? '')
    return (Number.isNaN(rightTime) ? 0 : rightTime) - (Number.isNaN(leftTime) ? 0 : leftTime)
  })

  const openOrders = orderedOrders.filter(
    (order) => order.status && OPEN_STATUSES.has(order.status),
  )
  const visibleOrders = orderFilter === 'open' ? openOrders : orderedOrders

  const positionValue = orderedPositions.reduce(
    (sum, row) => sum + (num(row.market_value) ?? 0),
    0,
  )
  const positionPl = orderedPositions
    .map((row) => num(row.unrealized_pl) ?? num(row.unrealized_gain_total))
    .filter((value): value is number => value !== null)
  const positionDay = orderedPositions
    .map((row) => num(row.unrealized_intraday_pl) ?? num(row.unrealized_gain_today))
    .filter((value): value is number => value !== null)

  const totalPl = positionPl.length ? positionPl.reduce((sum, value) => sum + value, 0) : null
  const totalDay = positionDay.length
    ? positionDay.reduce((sum, value) => sum + value, 0)
    : null
  // How much of the account is working: invested value as a share of equity.
  const exposure = equity && equity > 0 ? (positionValue / equity) * 100 : null

  return (
    <div className="blotter">
      <div className="blotter__tabs">
        <TabList
          value={tab}
          onChange={(value) => onTabChange(value as BlotterTab)}
          size="sm"
          hasDivider
        >
          <Tab
            value="positions"
            label={`Positions${positions.length ? ` (${positions.length})` : ''}`}
          />
          <Tab value="orders" label={`Orders${orders.length ? ` (${orders.length})` : ''}`} />
          <Tab value="watch" label="Watch" />
        </TabList>

        <div className="blotter__tabs-spacer" />

        {tab === 'orders' ? (
          <div className="blotter__filter">
            <SegmentedControl
              value={orderFilter}
              onChange={(value) => setOrderFilter(value === 'open' ? 'open' : 'all')}
              label="Order filter"
              size="sm"
            >
              <SegmentedControlItem value="all" label="All" />
              <SegmentedControlItem value="open" label="Open" />
            </SegmentedControl>
          </div>
        ) : null}
      </div>

      {tab === 'positions' && orderedPositions.length > 0 ? (
        <div className="blotter__summary">
          <span>
            <em>Value</em>
            <b>{fmtMoney(positionValue)}</b>
          </span>
          <span>
            <em>Day P/L</em>
            <b className={tone(totalDay)}>{totalDay === null ? '—' : fmtMoney(totalDay)}</b>
          </span>
          <span>
            <em>Unrealized</em>
            <b className={tone(totalPl)}>{totalPl === null ? '—' : fmtMoney(totalPl)}</b>
          </span>
          {exposure !== null ? (
            <span>
              <em>Exposure</em>
              <b>{exposure.toFixed(0)}%</b>
            </span>
          ) : null}
          <span className="blotter__flatten">
            <Button
              label={confirmFlatten ? 'Sure?' : 'Flatten'}
              variant={confirmFlatten ? 'destructive' : 'ghost'}
              size="sm"
              isLoading={flattening}
              isDisabled={flattening}
              onClick={() => {
                if (confirmFlatten) {
                  onFlatten()
                  setConfirmFlatten(false)
                } else {
                  setConfirmFlatten(true)
                }
              }}
            />
          </span>
        </div>
      ) : null}

      <div className="blotter__body">
        {tab === 'positions' ? (
          positionsError ? (
            <div className="blotter__empty blotter__empty--error">{positionsError}</div>
          ) : (
            <PositionsTable
              positions={orderedPositions}
              onClose={onClosePosition}
              closing={closingSymbol}
            />
          )
        ) : tab === 'watch' ? (
          <WatchPanel symbol={chartSymbol} onSelect={onWatchSelect} />
        ) : ordersError ? (
          <div className="blotter__empty blotter__empty--error">{ordersError}</div>
        ) : (
          <OrdersTable
            orders={visibleOrders}
            onCancel={onCancelOrder}
            canceling={cancelingId}
            emptyLabel={orderFilter === 'open' ? 'No open orders' : 'No orders'}
          />
        )}
      </div>
    </div>
  )
}
