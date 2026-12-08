/**
 * What the TradingView surface remembers between launches.
 *
 * `values` is a flat string map on purpose: it travels to SQLite as it is, it
 * never needs a migration when a widget gains a knob, and an unknown key is
 * simply ignored by `buildConfig`. Five keys are reserved and owned by the pane
 * rather than by a widget:
 *
 *   symbol       a TradingView symbol the user typed, overriding the mapped one
 *   symbols      the list for multi-symbol widgets, comma separated
 *   theme        `dark` | `light`
 *   locale       TradingView locale code
 *   transparent  `true` | `false`
 *   interval     the widget's own interval code, overriding the chart range
 *   links        `app` (a symbol click drives the terminal) or `browser`
 */

import type { TvFormat } from './catalog'

export interface TvPrefs {
  widget: string
  format: TvFormat
  values: Record<string, string>
}

export const DEFAULT_TV_PREFS: TvPrefs = {
  widget: 'advanced-chart',
  format: 'auto',
  values: {},
}

export const RESERVED_KEYS = [
  'symbol',
  'symbols',
  'theme',
  'locale',
  'transparent',
  'interval',
  'links',
] as const

/** Their locale codes, in the order the pane offers them. */
export const LOCALES = [
  { value: 'en', label: 'English' },
  { value: 'de', label: 'Deutsch' },
  { value: 'fr', label: 'Français' },
  { value: 'es', label: 'Español' },
  { value: 'it', label: 'Italiano' },
  { value: 'ja', label: '日本語' },
  { value: 'zh', label: '中文' },
] as const

/** Guard the shape that came back from disk before it is trusted. */
export function sanitizePrefs(raw: unknown): TvPrefs {
  if (!raw || typeof raw !== 'object') return DEFAULT_TV_PREFS
  const value = raw as Partial<TvPrefs>
  const format: TvFormat =
    value.format === 'component' || value.format === 'frame' ? value.format : 'auto'

  const source = value.values && typeof value.values === 'object' ? value.values : {}
  const values: Record<string, string> = {}
  for (const [key, entry] of Object.entries(source)) {
    if (typeof entry !== 'string') continue
    if (key.length > 60 || entry.length > 200) continue
    values[key] = entry
  }

  return {
    widget: typeof value.widget === 'string' && value.widget ? value.widget : DEFAULT_TV_PREFS.widget,
    format,
    values,
  }
}
