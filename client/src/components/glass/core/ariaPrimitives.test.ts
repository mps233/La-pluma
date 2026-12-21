// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Fragment, createElement, createRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  computeAnchoredPosition,
  useAnchoredOverlay,
  useControllableState,
  useDialogTrap,
  useRovingFocus,
} from './ariaPrimitives'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ariaPrimitives', () => {
  it('supports both uncontrolled and controlled flows in useControllableState', () => {
    const onChange = vi.fn()

    function Harness({ controlled }: { controlled?: string }) {
      const [val, setVal] = useControllableState({
        value: controlled,
        defaultValue: 'alpha',
        onChange,
      })
      return createElement(
        'div',
        null,
        createElement('span', { role: 'status' }, val),
        createElement('button', { type: 'button', onClick: () => setVal('beta') }, 'set-beta'),
        createElement('button', { type: 'button', onClick: () => setVal((prev) => `${prev}!`) }, 'append'),
      )
    }

    const { rerender } = render(createElement(Harness))
    expect(screen.getByRole('status').textContent).toBe('alpha')
    fireEvent.click(screen.getByRole('button', { name: 'set-beta' }))
    expect(screen.getByRole('status').textContent).toBe('beta')
    expect(onChange).toHaveBeenCalledWith('beta')

    fireEvent.click(screen.getByRole('button', { name: 'append' }))
    expect(screen.getByRole('status').textContent).toBe('beta!')

    onChange.mockClear()
    rerender(createElement(Harness, { controlled: 'gamma' }))
    expect(screen.getByRole('status').textContent).toBe('gamma')
    fireEvent.click(screen.getByRole('button', { name: 'set-beta' }))
    expect(onChange).toHaveBeenCalledWith('beta')
    // Controlled value stays gamma until parent updates it
    expect(screen.getByRole('status').textContent).toBe('gamma')
  })

  it('navigates roving focus with arrows, Home/End, disabled skip, and -1 fallback tabstop', () => {
    const onChange = vi.fn()
    const items = ['A', 'B', 'C', 'D']

    function RovingHarness({ activeIndex }: { activeIndex: number }) {
      const { getItemProps } = useRovingFocus({
        count: items.length,
        activeIndex,
        onActiveIndexChange: onChange,
        orientation: 'horizontal',
        isDisabled: (i) => i === 1,
      })
      return createElement(
        'div',
        { role: 'radiogroup' },
        ...items.map((label, idx) =>
          createElement(
            'button',
            {
              key: label,
              type: 'button',
              role: 'radio',
              'aria-checked': idx === activeIndex,
              disabled: idx === 1,
              ...getItemProps(idx),
            },
            label,
          ),
        ),
      )
    }

    const { rerender } = render(createElement(RovingHarness, { activeIndex: 0 }))
    const radios = screen.getAllByRole('radio')
    expect(radios[0]!.tabIndex).toBe(0)
    expect(radios[2]!.tabIndex).toBe(-1)

    // ArrowRight from index 0 skips disabled index 1 and moves focus to index 2
    fireEvent.keyDown(radios[0]!, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith(2)
    expect(document.activeElement).toBe(radios[2])

    // End jumps to last enabled item (index 3)
    fireEvent.keyDown(radios[2]!, { key: 'End' })
    expect(onChange).toHaveBeenLastCalledWith(3)
    expect(document.activeElement).toBe(radios[3])

    // Home jumps back to first enabled item (index 0)
    fireEvent.keyDown(radios[3]!, { key: 'Home' })
    expect(onChange).toHaveBeenLastCalledWith(0)
    expect(document.activeElement).toBe(radios[0])

    // Overflow activeIndex = -1 still keeps a keyboard-reachable tabIndex=0
    rerender(createElement(RovingHarness, { activeIndex: -1 }))
    expect(screen.getAllByRole('radio').some((el) => el.tabIndex === 0)).toBe(true)
  })

  it('clamps anchored overlays to viewport, flips placement, and handles outside click & Escape', () => {
    const flipped = computeAnchoredPosition(
      { top: 720, bottom: 760, left: 320, right: 380, width: 60, height: 40, x: 320, y: 720, toJSON: () => ({}) },
      { width: 240, height: 220 },
      { width: 400, height: 800 },
      { placement: 'bottom', align: 'start', offset: 8, viewportPadding: 8 },
    )
    expect(flipped.placement).toBe('top')
    expect(flipped.x).toBe(152) // 400 - 8 - 240
    expect(flipped.y).toBe(492) // 720 - 8 - 220
    expect(flipped.transformOrigin).toBe('bottom left')

    const anchorRef = createRef<HTMLButtonElement>()
    const floatingRef = createRef<HTMLDivElement>()
    function OverlayHarness() {
      const [open, setOpen] = useState(true)
      useAnchoredOverlay({ open, onOpenChange: setOpen, anchorRef, floatingRef })
      return createElement(
        'div',
        null,
        createElement(
          'button',
          {
            ref: anchorRef,
            type: 'button',
            onClick: () => setOpen((v) => !v),
          },
          'trigger',
        ),
        open
          ? createElement(
            'div',
            { ref: floatingRef, role: 'menu' },
            createElement('button', { type: 'button', role: 'menuitem' }, 'item'),
          )
          : null,
        createElement('button', { type: 'button' }, 'outside'),
      )
    }

    render(createElement(OverlayHarness))
    expect(screen.getByRole('menu')).toBeTruthy()

    // Escape closes and restores focus to anchor
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'trigger' }))

    // Reopen and dismiss via outside pointerdown
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }))
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.pointerDown(screen.getByRole('button', { name: 'outside' }))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('traps focus, honors [data-autofocus], Escape/Cmd+., inert siblings, and focus restore in useDialogTrap', () => {
    const onDismiss = vi.fn()

    const containerRef = createRef<HTMLDivElement>()
    function DialogHarness({ open, dismissible = true }: { open: boolean; dismissible?: boolean }) {
      const { handleBackdropPointerDown } = useDialogTrap({
        open,
        containerRef,
        dismissible,
        onDismiss,
      })
      return createElement(
        Fragment,
        null,
        createElement('button', { type: 'button' }, 'opener'),
        open
          ? createElement(
            'div',
            { onPointerDown: handleBackdropPointerDown, 'aria-label': 'backdrop' },
            createElement(
              'div',
              {
                ref: containerRef,
                role: 'dialog',
                'aria-modal': 'true',
              },
              createElement('button', { type: 'button' }, 'first'),
              createElement('button', { type: 'button', 'data-autofocus': '' }, 'preferred'),
              createElement('button', { type: 'button' }, 'last'),
            ),
          )
          : null,
      )
    }

    const bgSibling = document.createElement('div')
    bgSibling.textContent = 'background-app'
    document.body.appendChild(bgSibling)

    const { rerender } = render(createElement(DialogHarness, { open: false }))
    const opener = screen.getByRole('button', { name: 'opener' })
    opener.focus()

    rerender(createElement(DialogHarness, { open: true }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'preferred' }))
    expect(bgSibling.hasAttribute('inert')).toBe(true)

    // Tab wrap from last -> first
    const first = screen.getByRole('button', { name: 'first' })
    const last = screen.getByRole('button', { name: 'last' })
    last.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(first)

    // Shift+Tab wrap from first -> last
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)

    // Escape & Cmd+. dismiss when dismissible=true
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(document, { key: '.', metaKey: true })
    expect(onDismiss).toHaveBeenCalledTimes(2)

    // Blocked when dismissible=false
    onDismiss.mockClear()
    rerender(createElement(DialogHarness, { open: true, dismissible: false }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(document, { key: '.', metaKey: true })
    expect(onDismiss).not.toHaveBeenCalled()

    // Closing removes inert and restores opener focus
    rerender(createElement(DialogHarness, { open: false }))
    expect(bgSibling.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(opener)
    bgSibling.remove()
  })
})
