/**
 * Order ticket — the only place in the app that can spend money.
 *
 * The estimate block is a rough guide, not a guarantee: it uses the last bar
 * close for market orders and the typed limit price otherwise, so the user can
 * see roughly what they are about to commit before pressing the button.
 */

import { useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { SegmentedControl } from '@astryxdesign/core/SegmentedControl'
import { SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Selector } from '@astryxdesign/core/Selector'
import { Switch } from '@astryxdesign/core/Switch'

import { api, apiError, fmtMoney, fmtQty, isCrypto, num } from '../api'
import type { Account, CreateOrderRequest, Order, Position } from '../api'

export type OrderType = 'market' | 'limit' | 'stop' | 'stop_limit' | 'trailing_stop'
export type TimeInForce = 'day' | 'gtc' | 'ioc' | 'fok'
export type SizeMode = 'qty' | 'notional'

interface OrderTicketProps {
  symbol: string
  account: Account | null
  positions: Position[]
  lastPrice: number | null
  onSubmitted: (order: Order) => void
}

const ORDER_TYPES = [
  { value: 'market', label: 'Market' },
  { value: 'limit', label: 'Limit' },
  { value: 'stop', label: 'Stop' },
  { value: 'stop_limit', label: 'Stop limit' },
  { value: 'trailing_stop', label: 'Trailing' },
]

const TIME_IN_FORCE = [
  { value: 'day', label: 'Day' },
  { value: 'gtc', label: 'GTC' },
  { value: 'ioc', label: 'IOC' },
  { value: 'fok', label: 'FOK' },
]

// Alpaca crypto orders accept GTC and IOC only; Day and FOK are rejected.
const CRYPTO_TIME_IN_FORCE = [
  { value: 'gtc', label: 'GTC' },
  { value: 'ioc', label: 'IOC' },
]

export function OrderTicket({
  symbol,
  account,
  positions,
  lastPrice,
  onSubmitted,
}: OrderTicketProps) {
  const [side, setSide] = useState<'buy' | 'sell'>('buy')
  const [sizeMode, setSizeMode] = useState<SizeMode>('qty')
  const [orderType, setOrderType] = useState<OrderType>('market')
  const [qty, setQty] = useState<number | null>(1)
  const [notional, setNotional] = useState<number | null>(100)
  const [limitPrice, setLimitPrice] = useState<number | null>(null)
  const [stopPrice, setStopPrice] = useState<number | null>(null)
  const [trailPercent, setTrailPercent] = useState<number | null>(3)
  const [timeInForce, setTimeInForce] = useState<TimeInForce>('day')
  const [bracket, setBracket] = useState(false)
  const [takeProfit, setTakeProfit] = useState<number | null>(null)
  const [stopLoss, setStopLoss] = useState<number | null>(null)
  const [extended, setExtended] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const crypto = isCrypto(symbol)
  // The selector falls back to GTC before the stored Day value can be replaced.
  const effectiveTif =
    crypto && timeInForce !== 'gtc' && timeInForce !== 'ioc' ? 'gtc' : timeInForce

  const needsLimit = orderType === 'limit' || orderType === 'stop_limit'
  const needsStop = orderType === 'stop' || orderType === 'stop_limit'
  const needsTrail = orderType === 'trailing_stop'

  // Alpaca crypto has no trailing stop, so hide it from the crypto type list.
  const orderTypeOptions = crypto
    ? ORDER_TYPES.filter((entry) => entry.value !== 'trailing_stop')
    : ORDER_TYPES

  // A bracket needs a share quantity and a market/limit entry, and Alpaca has no
  // bracket for crypto. Hide the switch when it cannot be honoured.
  const canBracket =
    !crypto && sizeMode === 'qty' && (orderType === 'market' || orderType === 'limit')
  const useBracket = bracket && canBracket

  // A market order fills near the last trade; a limit/stop order uses its own
  // trigger price. Do not fall back to the last trade while that field is empty.
  const referencePrice = needsLimit ? limitPrice : needsStop ? stopPrice : lastPrice
  const estimate =
    sizeMode === 'qty'
      ? (qty ?? 0) * (referencePrice ?? 0)
      : (notional ?? 0)

  const buyingPower = num(account?.buying_power)
  const held = positions.find((position) => position.symbol === symbol)
  const heldQty = num(held?.qty) ?? num(held?.quantity)

  const canExtended = !crypto && orderType === 'limit' && effectiveTif === 'day'

  // Fill the quantity from buying power (buy) or the position (sell). Fractional
  // units for crypto, whole shares for equities.
  function quickSize(fraction: number) {
    if (side === 'sell') {
      if (heldQty && heldQty > 0) {
        setQty(Number((heldQty * fraction).toFixed(crypto ? 4 : 0)))
      }
      return
    }
    if (!buyingPower || !lastPrice || lastPrice <= 0) return
    const raw = (buyingPower * fraction) / lastPrice
    setQty(crypto ? Number(raw.toFixed(4)) : Math.max(0, Math.floor(raw)))
  }

  async function submit() {
    setError('')

    const request: CreateOrderRequest = {
      symbol,
      side,
      type: orderType,
      timeInForce: effectiveTif,
    }

    if (sizeMode === 'qty') {
      if (!qty || qty <= 0) {
        setError('Enter a quantity.')
        return
      }
      request.qty = qty
    } else {
      if (!notional || notional <= 0) {
        setError('Enter a notional.')
        return
      }
      request.notional = notional
    }

    if (needsLimit) {
      if (!limitPrice || limitPrice <= 0) {
        setError('Enter a limit price.')
        return
      }
      request.limitPrice = limitPrice
    }

    if (needsStop) {
      if (!stopPrice || stopPrice <= 0) {
        setError('Enter a stop price.')
        return
      }
      request.stopPrice = stopPrice
    }

    if (needsTrail) {
      if (!trailPercent || trailPercent <= 0 || trailPercent > 100) {
        setError('Enter a trail percent.')
        return
      }
      request.trailPercent = trailPercent
    }

    if (useBracket) {
      if (!takeProfit || takeProfit <= 0 || !stopLoss || stopLoss <= 0) {
        setError('Enter both bracket prices.')
        return
      }
      // Orientation check the backend repeats; doing it here gives an instant
      // message instead of a round trip.
      if (side === 'buy' && takeProfit <= stopLoss) {
        setError('Take profit must be above stop loss.')
        return
      }
      if (side === 'sell' && takeProfit >= stopLoss) {
        setError('Take profit must be below stop loss.')
        return
      }
      request.takeProfit = takeProfit
      request.stopLoss = stopLoss
    }

    if (canExtended && extended && !useBracket) {
      request.extendedHours = true
    }

    setBusy(true)
    try {
      const order = await api.createOrder(request)
      onSubmitted(order)
    } catch (err) {
      setError(apiError(err))
    } finally {
      setBusy(false)
    }
  }

  const buttonLabel = `${side === 'buy' ? 'Buy' : 'Sell'} ${symbol}`

  return (
    <div className="ticket">
      <div className="ticket__heading">
        <span>Order ticket</span>
        <span className="ticket__symbol">{symbol}</span>
      </div>

      <SegmentedControl
        value={side}
        onChange={(value) => setSide(value === 'sell' ? 'sell' : 'buy')}
        label="Order side"
        layout="fill"
      >
        <SegmentedControlItem value="buy" label="Buy" />
        <SegmentedControlItem value="sell" label="Sell" />
      </SegmentedControl>

      <SegmentedControl
        value={sizeMode}
        onChange={(value) => setSizeMode(value === 'notional' ? 'notional' : 'qty')}
        label="Size in"
        size="sm"
        layout="fill"
      >
        <SegmentedControlItem value="qty" label={crypto ? 'Units' : 'Shares'} />
        <SegmentedControlItem value="notional" label="Notional" />
      </SegmentedControl>

      {sizeMode === 'qty' ? (
        <>
          <NumberInput
            label="Quantity"
            value={qty}
            onChange={setQty}
            min={0}
            step={crypto ? 0.0001 : 1}
            isDisabled={busy}
          />
          <div className="ticket__row ticket__quick">
            <Button label="25%" variant="ghost" size="sm" onClick={() => quickSize(0.25)} isDisabled={busy} />
            <Button label="50%" variant="ghost" size="sm" onClick={() => quickSize(0.5)} isDisabled={busy} />
            <Button label="Max" variant="ghost" size="sm" onClick={() => quickSize(1)} isDisabled={busy} />
          </div>
        </>
      ) : (
        <NumberInput
          label="Notional"
          value={notional}
          onChange={setNotional}
          min={0}
          step={10}
          isDisabled={busy}
          units="$"
        />
      )}

      <div className="ticket__row">
        <Selector
          label="Type"
          options={orderTypeOptions}
          value={orderType}
          onChange={(value) => setOrderType(value as OrderType)}
          isDisabled={busy}
        />
        <Selector
          label="TIF"
          options={crypto ? CRYPTO_TIME_IN_FORCE : TIME_IN_FORCE}
          value={effectiveTif}
          onChange={(value) => setTimeInForce(value as TimeInForce)}
          isDisabled={busy}
        />
      </div>

      {needsTrail ? (
        <NumberInput
          label="Trail"
          labelTooltip="Percent behind the high-water mark"
          value={trailPercent}
          onChange={setTrailPercent}
          min={0.1}
          max={100}
          step={0.5}
          isDisabled={busy}
          units="%"
          width="100%"
        />
      ) : null}

      {needsLimit || needsStop ? (
        <div className="ticket__row">
          {needsLimit ? (
            <NumberInput
              label="Limit"
              value={limitPrice}
              onChange={setLimitPrice}
              min={0}
              step={0.01}
              placeholder="0.00"
              isDisabled={busy}
              units="$"
            />
          ) : null}
          {needsStop ? (
            <NumberInput
              label="Stop"
              value={stopPrice}
              onChange={setStopPrice}
              min={0}
              step={0.01}
              placeholder="0.00"
              isDisabled={busy}
              units="$"
            />
          ) : null}
        </div>
      ) : null}

      {canExtended ? (
        <Switch
          label="Extended hours"
          labelTooltip="Pre-market and after close"
          value={extended}
          onChange={setExtended}
          size="sm"
          labelSpacing="spread"
          isDisabled={busy}
        />
      ) : null}

      {canBracket ? (
        <Switch
          label="Bracket"
          labelTooltip="Take profit and stop loss exit legs"
          value={bracket}
          onChange={setBracket}
          size="sm"
          labelSpacing="spread"
          isDisabled={busy}
        />
      ) : null}

      {useBracket ? (
        <div className="ticket__row">
          <NumberInput
            label="Take profit"
            value={takeProfit}
            onChange={setTakeProfit}
            min={0}
            step={0.01}
            placeholder="0.00"
            isDisabled={busy}
            units="$"
          />
          <NumberInput
            label="Stop loss"
            value={stopLoss}
            onChange={setStopLoss}
            min={0}
            step={0.01}
            placeholder="0.00"
            isDisabled={busy}
            units="$"
          />
        </div>
      ) : null}
      <div className="ticket__summary">
        <div className="ticket__summary-row">
          <span>{side === 'buy' ? 'Est. cost' : 'Est. proceeds'}</span>
          <span>{estimate > 0 ? fmtMoney(estimate) : '—'}</span>
        </div>
        <div className="ticket__summary-row">
          <span>Buying power</span>
          <span>{buyingPower === null ? '—' : fmtMoney(buyingPower)}</span>
        </div>
        {side === 'sell' && heldQty ? (
          <div className="ticket__summary-row">
            <span>Held</span>
            <span>
              {fmtQty(heldQty)} {crypto ? 'units' : 'shares'}
            </span>
          </div>
        ) : null}
      </div>

      <Button
        label={buttonLabel}
        variant={side === 'buy' ? 'primary' : 'destructive'}
        onClick={submit}
        isLoading={busy}
        isDisabled={busy || !symbol}
        width="100%"
      />

      {error ? <div className="ticket__error">{error}</div> : null}
    </div>
  )
}
