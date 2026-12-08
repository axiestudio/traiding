/**
 * Monthly returns for one backtest run, grouped by year.
 *
 * A 12-column heatmap cannot show readable numbers in a 340 px rail, so this is
 * one row per month: label, a magnitude bar, and the exact percentage. Every
 * number comes from `result.monthlyReturns` (computed in Rust); the component
 * only chooses a bar width and a colour.
 */

import type { MonthReturn } from '../api'

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

interface MonthlyReturnsProps {
  returns: MonthReturn[]
}

interface YearBlock {
  year: number
  ytd: number | null
  months: Array<{ month: number; pct: number }>
}

function years(returns: MonthReturn[]): YearBlock[] {
  const byYear = new Map<number, Map<number, number>>()
  for (const entry of returns) {
    const months = byYear.get(entry.year) ?? new Map<number, number>()
    months.set(entry.month, entry.pct)
    byYear.set(entry.year, months)
  }

  return [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, months]) => {
      const ordered = [...months.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([month, pct]) => ({ month, pct }))
      const ytd =
        ordered.length === 0
          ? null
          : (ordered.reduce((product, cell) => product * (1 + cell.pct / 100), 1) - 1) * 100
      return { year, ytd, months: ordered }
    })
}

function tone(pct: number): string {
  return pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat'
}

function pctLabel(pct: number): string {
  const value = Math.abs(pct) >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10
  return `${value > 0 ? '+' : ''}${value}%`
}

export function MonthlyReturns({ returns }: MonthlyReturnsProps) {
  const blocks = years(returns)
  if (blocks.length === 0) {
    return <div className="mreturns__empty">No closed months</div>
  }

  const scale = Math.max(
    1,
    ...blocks.flatMap((block) => block.months.map((cell) => Math.abs(cell.pct))),
  )

  return (
    <div className="mreturns">
      {blocks.map((block) => (
        <div className="mreturns__year" key={block.year}>
          <div className="mreturns__head">
            <span className="mreturns__year-label">{block.year}</span>
            <span className={`mreturns__ytd cell-num ${block.ytd === null ? 'flat' : tone(block.ytd)}`}>
              {block.ytd === null ? '' : `YTD ${pctLabel(block.ytd)}`}
            </span>
          </div>
          {block.months.map((cell) => (
            <div className="mreturns__row" key={cell.month}>
              <span className="mreturns__month">{MONTH_NAMES[cell.month - 1]}</span>
              <span className="mreturns__track" aria-hidden="true">
                <i
                  className={`mreturns__bar ${tone(cell.pct)}`}
                  style={{ width: `${Math.max(2, (Math.abs(cell.pct) / scale) * 100)}%` }}
                />
              </span>
              <span className={`mreturns__value cell-num ${tone(cell.pct)}`}>
                {pctLabel(cell.pct)}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
