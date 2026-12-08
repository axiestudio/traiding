/**
 * Full closed-trade log for one backtest run.
 *
 * Every row is one round trip, newest first. Numbers are the engine's: P/L and
 * return percentage are never recomputed here. The list scrolls inside the pane
 * so a hundred trades never push the metrics off screen.
 */

import { fmtMoney, signed } from '../api'
import type { ClosedTrade } from '../api'

interface TradesTableProps {
  trades: ClosedTrade[]
}

function shortDate(time: number): string {
  return new Date(time * 1000).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

export function TradesTable({ trades }: TradesTableProps) {
  if (trades.length === 0) {
    return <div className="trades__empty">No closed trades</div>
  }

  const ordered = [...trades].reverse()

  return (
    <div className="trades">
      <div className="trades__row trades__row--head">
        <span>Entry</span>
        <span>Exit</span>
        <span className="cell-num">Hold</span>
        <span className="cell-num">P/L</span>
        <span className="cell-num">%</span>
      </div>
      <div className="trades__scroll">
        {ordered.map((trade, index) => {
          const tone = trade.pnl > 0 ? 'up' : trade.pnl < 0 ? 'down' : 'flat'
          return (
            <div className="trades__row" key={`${trade.entryTime}-${trade.exitTime}-${index}`}>
              <span className="trades__date">{shortDate(trade.entryTime)}</span>
              <span className="trades__date">{shortDate(trade.exitTime)}</span>
              <span className="trades__num cell-num">{trade.holdingDays}d</span>
              <span className={`trades__num cell-num ${tone}`}>{fmtMoney(trade.pnl)}</span>
              <span className={`trades__num cell-num ${tone}`}>{signed(trade.returnPct)}%</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
