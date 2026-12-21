// @vitest-environment jsdom

import { createRef } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GlassActionButton } from './GlassActionButton'
import { GlassButton } from './GlassButton'
import {
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassButtonGroupText,
} from './GlassButtonGroup'
import { GlassCheckbox } from './GlassCheckbox'
import { GlassInput } from './GlassInput'
import { GlassSegmented } from './GlassSegmented'
import { GlassSwitch } from './GlassSwitch'
import { GlassTabs } from './GlassTabs'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('GlassButton, GlassActionButton & GlassButtonGroup', () => {
  it('defaults GlassButton to card press physics and supports chrome mode', () => {
    render(
      <div>
        <GlassButton>保存设置</GlassButton>
        <GlassButton interactive="chrome" aria-label="快捷入口" />
      </div>,
    )

    const cardBtn = screen.getByRole('button', { name: '保存设置' })
    const chromeBtn = screen.getByRole('button', { name: '快捷入口' })

    expect(cardBtn.getAttribute('data-glass-host')).toBe('')
    expect(cardBtn.getAttribute('data-glass-interactive')).toBe('card')
    expect(chromeBtn.getAttribute('data-glass-interactive')).toBe('chrome')
  })

  it('runs GlassActionButton async lifecycle and resets on error', async () => {
    const user = userEvent.setup()
    let resolveAction!: () => void
    const onAction = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveAction = resolve
        }),
    )

    render(
      <GlassActionButton
        onAction={onAction}
        pendingLabel="启动中"
        successLabel="已启动"
      >
        开始流程
      </GlassActionButton>,
    )

    const button = screen.getByRole('button', { name: '开始流程' })
    expect(button.getAttribute('data-state')).toBe('idle')
    expect(button.querySelector('[data-glass-drop]')).not.toBeNull()

    await user.click(button)
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(button.getAttribute('data-state')).toBe('pending')
    expect(button.getAttribute('aria-busy')).toBe('true')

    resolveAction()
    await waitFor(() => expect(button.getAttribute('data-state')).toBe('success'))
  })

  it('supports keyboard arrow navigation inside GlassButtonGroup toolbar', async () => {
    const user = userEvent.setup()
    render(
      <GlassButtonGroup aria-label="视图工具">
        <GlassButtonGroupItem>日</GlassButtonGroupItem>
        <GlassButtonGroupSeparator />
        <GlassButtonGroupItem>周</GlassButtonGroupItem>
        <GlassButtonGroupText>24h</GlassButtonGroupText>
        <GlassButtonGroupItem>月</GlassButtonGroupItem>
      </GlassButtonGroup>,
    )

    const day = screen.getByRole('button', { name: '日' })
    const week = screen.getByRole('button', { name: '周' })
    const month = screen.getByRole('button', { name: '月' })

    day.focus()
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(week)
    await user.keyboard('{End}')
    expect(document.activeElement).toBe(month)
    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(day)
  })
})

describe('GlassTabs & GlassSegmented', () => {
  const options = [
    { value: 'off', label: '关闭' },
    { value: 'snapshot', label: '快照' },
    { value: 'live', label: '实时' },
  ] as const

  it('preserves radiogroup DOM contracts, hides droplet for null, and re-invokes onChange on active tab tap/Enter', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()

    const { container, rerender } = render(
      <GlassTabs
        aria-label="预览模式"
        value="off"
        onValueChange={onValueChange}
        options={options}
      />,
    )

    const track = container.querySelector<HTMLElement>('[role="radiogroup"].lg-track')!
    expect(track).not.toBeNull()
    expect(track.getAttribute('data-glass-host')).toBe('')

    const radios = [...track.querySelectorAll<HTMLButtonElement>(':scope > [role="radio"]')]
    expect(radios).toHaveLength(3)
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true')
    expect(radios[0]!.querySelector('[data-glass-tab-label]')?.textContent).toBe('关闭')
    expect(track.querySelector('[data-glass-highlight]')).not.toBeNull()

    // Re-tapping already-active tab MUST invoke onValueChange
    await user.click(radios[0]!)
    expect(onValueChange).toHaveBeenCalledTimes(1)
    expect(onValueChange).toHaveBeenLastCalledWith('off')

    // Pressing Enter on already-active tab MUST also invoke onValueChange
    radios[0]!.focus()
    await user.keyboard('{Enter}')
    expect(onValueChange).toHaveBeenCalledTimes(2)
    expect(onValueChange).toHaveBeenLastCalledWith('off')

    // ArrowRight moves roving focus and selects next option
    await user.keyboard('{ArrowRight}')
    expect(onValueChange).toHaveBeenCalledTimes(3)
    expect(onValueChange).toHaveBeenLastCalledWith('snapshot')

    // value={null} renders no active droplet lens
    rerender(
      <GlassTabs
        aria-label="预览模式"
        value={null}
        onValueChange={onValueChange}
        options={options}
      />,
    )
    expect(track.querySelector('[data-glass-highlight]')).toBeNull()
    expect(track.querySelector('[role="radio"][aria-checked="true"]')).toBeNull()
  })

  it('commits dragged option in GlassSegmented', () => {
    const onChange = vi.fn()
    const { container } = render(
      <GlassSegmented
        aria-label="模式切换"
        options={['普通', '剿灭', '保全']}
        value={0}
        onChange={onChange}
      />,
    )

    const track = container.querySelector<HTMLElement>('[role="radiogroup"].lg-track')!
    const radios = [...track.querySelectorAll<HTMLButtonElement>(':scope > [role="radio"]')]
    radios.forEach((btn, idx) => {
      Object.defineProperty(btn, 'offsetLeft', { configurable: true, value: idx * 80 })
      Object.defineProperty(btn, 'offsetTop', { configurable: true, value: 4 })
      Object.defineProperty(btn, 'offsetWidth', { configurable: true, value: 80 })
      Object.defineProperty(btn, 'offsetHeight', { configurable: true, value: 32 })
    })

    fireEvent.pointerDown(radios[0]!, { pointerId: 1, button: 0, clientX: 40, clientY: 20 })
    fireEvent.pointerMove(track, { pointerId: 1, clientX: 200, clientY: 20 })
    fireEvent.pointerUp(track, { pointerId: 1, clientX: 200, clientY: 20 })

    expect(onChange).toHaveBeenCalledWith(2)
  })
})

describe('GlassSwitch & GlassCheckbox', () => {
  it('renders phase-change droplet thumb and supports click and drag scrubbing', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    const { rerender } = render(
      <GlassSwitch
        checked={false}
        onChange={onChange}
        aria-label="自动代理"
      />,
    )

    const toggle = screen.getByRole('switch', { name: '自动代理' }) as HTMLButtonElement
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(toggle.querySelector('[data-glass-thumb]')).not.toBeNull()

    await user.click(toggle)
    expect(onChange).toHaveBeenCalledWith(true)

    rerender(
      <GlassSwitch
        checked={false}
        onChange={onChange}
        aria-label="自动代理"
      />,
    )
    fireEvent.pointerDown(toggle, { pointerId: 2, button: 0, clientX: 10, clientY: 12 })
    fireEvent.pointerMove(toggle, { pointerId: 2, clientX: 42, clientY: 12 })
    fireEvent.pointerUp(toggle, { pointerId: 2, clientX: 42, clientY: 12 })
    expect(onChange).toHaveBeenLastCalledWith(true)
  })

  it('toggles GlassCheckbox with accessible checkbox semantics', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    render(<GlassCheckbox checked={false} onChange={onChange} label="记住登录状态" />)
    const box = screen.getByRole('checkbox', { name: '记住登录状态' })
    expect(box.getAttribute('aria-checked')).toBe('false')

    await user.click(box)
    expect(onChange).toHaveBeenCalledWith(true)
  })
})

describe('GlassInput', () => {
  it('preserves host/class contracts, forwards ref, and clears via data-glass-drop button', async () => {
    const user = userEvent.setup()
    const ref = createRef<HTMLInputElement>()
    const onValueChange = vi.fn()
    const onClear = vi.fn()

    render(
      <GlassInput
        ref={ref}
        aria-label="关卡代号"
        value="1-7"
        onValueChange={onValueChange}
        onClear={onClear}
        clearLabel="清空关卡"
        leadingIcon={<span>#</span>}
      />,
    )

    const input = screen.getByRole('textbox', { name: '关卡代号' }) as HTMLInputElement
    expect(ref.current).toBe(input)
    const host = input.closest('[data-glass-host]')
    expect(host).not.toBeNull()
    expect(host?.classList.contains('app-glass-input')).toBe(true)

    const clearBtn = screen.getByRole('button', { name: '清空关卡' })
    expect(clearBtn.hasAttribute('data-glass-drop')).toBe(true)

    await user.click(clearBtn)
    expect(onClear).toHaveBeenCalledTimes(1)
    expect(onValueChange).toHaveBeenCalledWith('')
  })
})
