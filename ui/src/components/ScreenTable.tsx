/**
 * Strategy screen: all four rules on one symbol, ranked on data they never saw.
 *
 * The point of this block is honesty. A full-window backtest is the number that
 * flatters a strategy; the holdout column is the one that has to survive. Rows are
 * ordered by holdout Sharpe, and clicking one adopts that strategy into the form
 * above so it can be run or replayed properly.
 */

import { Button } from '@astryxdesign/core/Button'

import { fmtNum, signed } from '../api'
import type { ScreenResult } from '../api'

interface ScreenTableProps {
  screen: ScreenResult | null
  loading: boolean
  error: string
  onCompare: () => void
  onAdopt: (strategyId: string) => void
}

function tone(value: number): string {
  return value > 0 ? 'up' : value < 0 ? 'down' : 'flat'
}

function pct(value: number): string {
  return `${signed(value)}%`
}

export function ScreenTable({ screen, loading, error, onCompare, onAdopt }: ScreenTableProps) {
  return (
    <div className="screen">
      <div className="screen__head">
        <span className="screen__title">Compare</span>
        <Button
          label={loading ? 'Screening…' : 'Compare all'}
          variant="secondary"
          size="sm"
          isLoading={loading}
          isDisabled={loading}
          onClick={onCompare}
        />
      </div>

      {error ? <div className="ticket__error">{error}</div> : null}

      {screen ? (
        <>
          <div className="screen__meta">
            Holdout from {screen.splitDate} · {fmtNum(screen.splitPct, 0)}% test
          </div>
          <table className="screen__table">
            <thead>
              <tr>
                <th scope="col">Strategy</th>
                <th scope="col" className="cell-num">
                  Test
                </th>
                <th scope="col" className="cell-num">
                  Holdout
                </th>
                <th scope="col" className="cell-num">
                  Sharpe
                </th>
              </tr>
            </thead>
            <tbody>
              {screen.rows.map((row) => (
                <tr key={row.strategy}>
                  <th scope="row">
                    <button
                      type="button"
                      className="screen__pick"
                      onClick={() => onAdopt(row.strategy)}
                      title={`Use ${row.label}`}
                    >
                      {row.label}
                    </button>
                  </th>
                  <td className={`cell-num ${tone(row.inSample.totalReturnPct)}`}>
                    {pct(row.inSample.totalReturnPct)}
                  </td>
                  <td className={`cell-num ${tone(row.outSample.totalReturnPct)}`}>
                    {pct(row.outSample.totalReturnPct)}
                  </td>
                  <td className="cell-num">{fmtNum(row.outSample.sharpe, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="screen__meta">
            {fmtNum(screen.fees, 0)} bps fee · {fmtNum(screen.slippage, 0)} bps slippage
          </div>
        </>
      ) : null}
    </div>
  )
}
