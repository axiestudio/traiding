/**
 * The control strip under the widget picker.
 *
 * Only names the mounted widget actually reads are offered: the shared ones the
 * pane owns (symbol, theme, locale, transparency) plus whatever the catalogue
 * declares for that widget. A control that changes nothing would be worse than
 * no control at all, so the list is short and true.
 */

import { Selector } from '@astryxdesign/core/Selector'
import { Switch } from '@astryxdesign/core/Switch'
import { TextInput } from '@astryxdesign/core/TextInput'

import { hasSymbolList, TV_INTERVALS, type TvWidget } from '../tv/catalog'
import { LOCALES } from '../tv/prefs'

interface TvControlsProps {
  widget: TvWidget
  config: Record<string, unknown>
  values: Record<string, string>
  /** The symbol this pane maps from the app's own, shown as the placeholder. */
  mappedSymbol: string
  /** The interval the app's range implies, shown until one is picked here. */
  derivedInterval: string
  onChange: (key: string, value: string) => void
}

const THEMES = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
]

const LINKS = [
  { value: 'app', label: 'This terminal' },
  { value: 'browser', label: 'TradingView' },
]

export function TvControls({
  widget,
  config,
  values,
  mappedSymbol,
  derivedInterval,
  onChange,
}: TvControlsProps) {
  const multi = hasSymbolList(config)
  const theme = values.theme ?? 'dark'
  const locale = values.locale ?? 'en'
  const transparent = values.transparent === 'true'

  return (
    <>
      {multi ? (
        <TextInput
          label="Symbols"
          value={values.symbols ?? ''}
          placeholder="Comma separated"
          onChange={(value) => onChange('symbols', value)}
          size="sm"
        />
      ) : (
        <TextInput
          label="Symbol"
          value={values.symbol ?? ''}
          placeholder={mappedSymbol}
          onChange={(value) => onChange('symbol', value)}
          size="sm"
        />
      )}

      <Selector
        label="Theme"
        options={THEMES}
        value={theme}
        onChange={(value) => onChange('theme', value)}
        size="sm"
      />

      <Selector
        label="Locale"
        options={LOCALES.map((entry) => ({ value: entry.value, label: entry.label }))}
        value={locale}
        onChange={(value) => onChange('locale', value)}
        size="sm"
      />

      {widget.interval ? (
        <Selector
          label="Interval"
          options={TV_INTERVALS.map((entry) => ({ value: entry.value, label: entry.label }))}
          value={values.interval ?? derivedInterval}
          onChange={(value) => onChange('interval', value)}
          size="sm"
        />
      ) : null}

      <Selector
        label="Links"
        options={LINKS}
        value={values.links ?? 'app'}
        onChange={(value) => onChange('links', value)}
        size="sm"
        labelTooltip="Where a symbol click inside the widget goes"
      />

      {widget.options?.map((option) =>
        option.kind === 'select' ? (
          <Selector
            key={option.key}
            label={option.label}
            options={(option.choices ?? []).map((choice) => ({
              value: choice.value,
              label: choice.label,
            }))}
            value={values[option.key] ?? option.value}
            onChange={(value) => onChange(option.key, value)}
            size="sm"
          />
        ) : (
          <Switch
            key={option.key}
            label={option.label}
            value={(values[option.key] ?? option.value) === 'true'}
            onChange={(checked) => onChange(option.key, checked ? 'true' : 'false')}
            size="sm"
          />
        ),
      )}

      <Switch
        label="Transparent"
        value={transparent}
        onChange={(checked) => onChange('transparent', checked ? 'true' : 'false')}
        size="sm"
        labelTooltip="Let the terminal background through"
      />
    </>
  )
}
