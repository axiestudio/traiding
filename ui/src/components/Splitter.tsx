/**
 * Draggable pane divider.
 *
 * The terminal is a grid, so a splitter does not measure panes: it owns one
 * pane size and reports a clamped pixel value. Pointer capture keeps the drag
 * alive when the cursor leaves the 7 px handle; arrows resize from the keyboard
 * and a double-click restores the default layout.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

type Orientation = 'vertical' | 'horizontal'

interface SplitterProps {
  /** `vertical` draws a column divider; `horizontal` a row divider. */
  orientation: Orientation
  label: string
  value: number
  min: number
  max: number
  /** True when the sized pane sits after the divider (rail, blotter). */
  invert?: boolean
  onChange: (value: number) => void
  onReset: () => void
}

const STEP = 16

export function Splitter({
  orientation,
  label,
  value,
  min,
  max,
  invert = false,
  onChange,
  onReset,
}: SplitterProps) {
  const [dragging, setDragging] = useState(false)
  const startRef = useRef({ pointer: 0, value })

  const clamp = useCallback(
    (next: number) => Math.round(Math.min(max, Math.max(min, next))),
    [min, max],
  )

  const apply = useCallback(
    (next: number) => {
      const clamped = clamp(next)
      if (clamped !== value) onChange(clamped)
    },
    [clamp, onChange, value],
  )

  // A drag over the chart should not select text or show an I-beam.
  useEffect(() => {
    if (!dragging) return
    const { style } = document.body
    const previousCursor = style.cursor
    const previousSelect = style.userSelect
    style.cursor = orientation === 'vertical' ? 'col-resize' : 'row-resize'
    style.userSelect = 'none'
    return () => {
      style.cursor = previousCursor
      style.userSelect = previousSelect
    }
  }, [dragging, orientation])

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    startRef.current = {
      pointer: orientation === 'vertical' ? event.clientX : event.clientY,
      value,
    }
    setDragging(true)
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragging) return
    const pointer = orientation === 'vertical' ? event.clientX : event.clientY
    const delta = pointer - startRef.current.pointer
    apply(startRef.current.value + (invert ? -delta : delta))
  }

  function stopDragging(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragging) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    setDragging(false)
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const vertical = orientation === 'vertical'
    const before = vertical ? 'ArrowLeft' : 'ArrowUp'
    const after = vertical ? 'ArrowRight' : 'ArrowDown'

    if (event.key === before || event.key === after) {
      event.preventDefault()
      const direction = event.key === after ? STEP : -STEP
      apply(value + (invert ? -direction : direction))
    } else if (event.key === 'Home') {
      event.preventDefault()
      apply(min)
    } else if (event.key === 'End') {
      event.preventDefault()
      apply(max)
    }
  }

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      data-dragging={dragging}
      className={`splitter splitter--${orientation}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stopDragging}
      onPointerCancel={stopDragging}
      onLostPointerCapture={() => setDragging(false)}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  )
}
