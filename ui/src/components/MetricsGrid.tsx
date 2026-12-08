/** The shared metric block: one grid, used by both backtest modes. */

import { fmtMoney, fmtNum, signed } from '../api'
import type { Metrics } from '../api'

interface MetricsGridProps {
  metrics: Metrics
  finalEquity: number
  /** `Score` for a finished replay, `Performance` for an auto run. */
  title?: string
}

function pct(value: number): string {
  return `${signed(value)}%`
}

function tone(value: number): string {
  return value > 0 ? 'up' : value < 0 ? 'down' : 'flat'
}

/** A ratio, not a percentage: Sharpe 1.21, never 121 %. */
function ratio(value: number): string {
  return Number.isFinite(value) ? fmtNum(value, 2) : '—'
}

export function MetricsGrid({ metrics, finalEquity, title }: MetricsGridProps) {
  const noLosses = metrics.losses === 0 && metrics.wins > 0
  return (
    <div className="metrics">
      {title ? <div className="metrics__title">{title}</div> : null}
      <div className="metrics__grid">
        <Cell label="Return" value={pct(metrics.totalReturnPct)} tone={tone(metrics.totalReturnPct)} />
        <Cell
          label="Benchmark"
          value={pct(metrics.benchmarkReturnPct)}
          tone={tone(metrics.benchmarkReturnPct)}
        />
        <Cell label="Alpha" value={pct(metrics.alphaPct)} tone={tone(metrics.alphaPct)} />
        <Cell label="CAGR" value={pct(metrics.cagrPct)} tone={tone(metrics.cagrPct)} />
        <Cell label="Max DD" value={pct(metrics.maxDrawdownPct)} tone="down" />
        <Cell label="Sharpe" value={ratio(metrics.sharpe)} tone={tone(metrics.sharpe)} />
        <Cell label="Sortino" value={ratio(metrics.sortino)} tone={tone(metrics.sortino)} />
        <Cell label="Calmar" value={ratio(metrics.calmar)} tone={tone(metrics.calmar)} />
        <Cell
          label="Profit factor"
          value={noLosses ? '—' : ratio(metrics.profitFactor)}
          tone="flat"
        />
        <Cell
          label="Win rate"
          value={`${fmtNum(metrics.winRatePct)}%`}
          tone={metrics.winRatePct >= 50 ? 'up' : 'flat'}
        />
        <Cell
          label="Expectancy"
          value={pct(metrics.expectancyPct)}
          tone={tone(metrics.expectancyPct)}
        />
        <Cell label="Trades" value={`${metrics.wins}W ${metrics.losses}L`} tone="flat" />
        <Cell label="Exposure" value={`${fmtNum(metrics.exposurePct)}%`} tone="flat" />
        <Cell label="Under water" value={`${metrics.drawdownDays}d`} tone="flat" />
        <Cell
          label="Streaks"
          value={`${metrics.longestWinStreak}W ${metrics.longestLossStreak}L`}
          tone="flat"
        />
        <Cell label="Equity" value={fmtMoney(finalEquity)} tone="flat" />
      </div>
    </div>
  )
}

function Cell({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="metrics__cell">
      <span className="metrics__label">{label}</span>
      <span className={`metrics__value cell-num ${tone}`}>{value}</span>
    </div>
  )
}
