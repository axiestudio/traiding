/**
 * Positions table: what the account currently holds, with day and total
 * unrealised P/L, and a two-click liquidate action so a stray click cannot
 * send a market order.
 */

import { useEffect, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { Table, type TableColumn } from '@astryxdesign/core/Table'

import { fmtMoney, fmtQty, num, signed } from '../api'
import type { Position } from '../api'

interface PositionsTableProps {
  positions: Position[]
  onClose: (symbol: string) => void
  closing: string | null
}

const CRYPTO_QUOTES = ['USDT', 'USDC', 'USD', 'BTC', 'ETH']

/** Positions come back as PAXGUSD; the chart and ticket say PAXG/USD. */
function symbolLabel(row: Position): string {
  if (row.asset_class !== 'crypto' || row.symbol.includes('/')) return row.symbol
  const quote = CRYPTO_QUOTES.find(
    (candidate) => row.symbol.endsWith(candidate) && row.symbol.length > candidate.length,
  )
  return quote ? `${row.symbol.slice(0, -quote.length)}/${quote}` : row.symbol
}

function plCell(value: number | null, pct: number | null) {
  if (value === null) return <span className="cell-num flat">—</span>
  return (
    <div className={value > 0 ? 'up' : value < 0 ? 'down' : 'flat'}>
      <div className="cell-num">{fmtMoney(value)}</div>
      {pct !== null ? <div className="cell-sub">{signed(pct * 100)}%</div> : null}
    </div>
  )
}

export function PositionsTable({ positions, onClose, closing }: PositionsTableProps) {
  const [confirming, setConfirming] = useState<string | null>(null)

  // The confirm step expires so a considered click does not stay armed forever.
  useEffect(() => {
    if (!confirming) return
    const timer = window.setTimeout(() => setConfirming(null), 4000)
    return () => window.clearTimeout(timer)
  }, [confirming])

  const columns: TableColumn<Position>[] = [
    {
      key: 'symbol',
      header: 'Symbol',
      width: { type: 'pixel', value: 88 },
      renderCell: (row) => <span className="cell-symbol">{symbolLabel(row)}</span>,
    },
    {
      key: 'qty',
      header: 'Qty',
      align: 'end',
      width: { type: 'pixel', value: 68 },
      renderCell: (row) => (
        <span className="cell-num">{fmtQty(num(row.qty) ?? num(row.quantity))}</span>
      ),
    },
    {
      key: 'avg',
      header: 'Avg entry',
      align: 'end',
      width: { type: 'pixel', value: 92 },
      renderCell: (row) => (
        <span className="cell-num">
          {fmtMoney(num(row.avg_entry_price) ?? num(row.average_entry_price))}
        </span>
      ),
    },
    {
      key: 'last',
      header: 'Last',
      align: 'end',
      width: { type: 'pixel', value: 84 },
      renderCell: (row) => <span className="cell-num">{fmtMoney(row.current_price)}</span>,
    },
    {
      key: 'day',
      header: 'Day P/L',
      align: 'end',
      width: { type: 'pixel', value: 96 },
      renderCell: (row) => {
        const day = num(row.unrealized_intraday_pl) ?? num(row.unrealized_gain_today)
        const pct =
          num(row.unrealized_intraday_plpc) ?? num(row.unrealized_gain_today_percent)
        return plCell(day, pct)
      },
    },
    {
      key: 'value',
      header: 'Value',
      align: 'end',
      width: { type: 'pixel', value: 100 },
      renderCell: (row) => <span className="cell-num">{fmtMoney(row.market_value)}</span>,
    },
    {
      key: 'pl',
      header: 'P/L',
      align: 'end',
      width: { type: 'pixel', value: 112 },
      renderCell: (row) => {
        const pl = num(row.unrealized_pl) ?? num(row.unrealized_gain_total)
        const pct = num(row.unrealized_plpc) ?? num(row.unrealized_gain_total_percent)
        return plCell(pl, pct)
      },
    },
    {
      key: 'actions',
      header: '',
      align: 'end',
      width: { type: 'pixel', value: 86 },
      renderCell: (row) => {
        const armed = confirming === row.symbol
        return (
          <Button
            label={armed ? 'Confirm' : 'Close'}
            size="sm"
            variant={armed ? 'primary' : 'destructive'}
            onClick={() => {
              if (armed) {
                setConfirming(null)
                onClose(row.symbol)
              } else {
                setConfirming(row.symbol)
              }
            }}
            isDisabled={closing !== null}
            isLoading={closing === row.symbol}
          />
        )
      },
    },
  ]

  if (positions.length === 0) {
    return <div className="blotter__empty">No open positions</div>
  }

  return (
    <Table
      data={positions}
      columns={columns}
      idKey="symbol"
      density="compact"
      dividers="rows"
      hasHover
      textOverflow="truncate"
    />
  )
}
