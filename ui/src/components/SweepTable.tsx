/**
 * Parameter sweep: the strategy's own grid, ranked by Sharpe.
 *
 * A sweep is a quick look, not a stored run: it tests each parameter set over
 * the same bars and hands back the best few. Clicking a row adopts that set into
 * the form above and runs the real backtest, so what is kept is a proper run.
 */

import { fmtNum, signed } from '../api'
import type { SweepResult, SweepRow } from '../api'

interface SweepTableProps {
  result: SweepResult | null
  loading: boolean
  error: string
  onAdopt: (row: SweepRow) => void
}

function tone(value: number): string {
  return value > 0 ? 'up' : value < 0 ? 'down' : 'flat'
}

export function SweepTable({ result, loading, error, onAdopt }: SweepTableProps) {
  if (error) return <div className="ticket__error">{error}</div>
  if (!result) return null
  if (result.rows.length === 0) {
    return <div className="sweep__empty">{loading ? 'Testing…' : 'No set traded.'}</div>
  }

  return (
    <div className="sweep">
      <div className="sweep__head">
        <span className="sweep__title">Best by Sharpe</span>
        <span className="sweep__meta">{result.evaluated} tested</span>
      </div>
      <table className="sweep__table">
        <thead>
          <tr>
            <th scope="col">{result.strategy}</th>
            <th scope="col" className="cell-num">
              Return
            </th>
            <th scope="col" className="cell-num">
              Sharpe
            </th>
            <th scope="col" className="cell-num">
              DD
            </th>
            <th scope="col" className="cell-num">
              Trades
            </th>
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">
                <button
                  type="button"
                  className="sweep__pick"
                  onClick={() => onAdopt(row)}
                  title={`Run ${row.label}`}
                >
                  {row.label}
                </button>
              </th>
              <td className={`cell-num ${tone(row.totalReturnPct)}`}>
                {signed(row.totalReturnPct)}%
              </td>
              <td className="cell-num">{fmtNum(row.sharpe, 2)}</td>
              <td className="cell-num down">{signed(row.maxDrawdownPct)}%</td>
              <td className="cell-num">{row.trades}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
