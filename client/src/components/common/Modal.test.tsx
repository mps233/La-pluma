// @vitest-environment jsdom

import { useState } from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmDialog, Modal } from './Modal'

afterEach(cleanup)

describe('ConfirmDialog', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  })

  afterEach(() => {
    document.body.style.overflow = ''
    vi.restoreAllMocks()
  })

  it('exposes alert-dialog semantics and starts on the safe action', () => {
    render(
      <ConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        title="清空日志？"
        message="此操作无法撤销。"
      />,
    )

    const dialog = screen.getByRole('alertdialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(dialog.getAttribute('aria-labelledby') || '')?.textContent).toBe('清空日志？')
    expect(document.getElementById(dialog.getAttribute('aria-describedby') || '')?.textContent).toContain('此操作无法撤销。')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '取消' }))
    expect(dialog.hasAttribute('data-glass-host')).toBe(true)
    expect(dialog.getAttribute('data-glass-elevation')).toBe('sheet')
    expect(dialog.getAttribute('data-open')).not.toBeNull()
  })

  it('keeps keyboard focus inside the dialog and handles Escape', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<ConfirmDialog isOpen onClose={onClose} onConfirm={vi.fn()} />)

    const confirmButton = screen.getByRole('button', { name: '确认' })
    confirmButton.focus()
    await user.tab()
    expect(screen.getByRole('alertdialog').contains(document.activeElement)).toBe(true)

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('waits for an asynchronous confirmation before closing', async () => {
    const user = userEvent.setup()
    let resolveConfirm: (() => void) | undefined
    const onConfirm = vi.fn(() => new Promise<void>(resolve => {
      resolveConfirm = resolve
    }))
    const onClose = vi.fn()

    render(<ConfirmDialog isOpen onClose={onClose} onConfirm={onConfirm} />)
    await user.click(screen.getByRole('button', { name: '确认' }))

    expect(onClose).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('处理中...')
    expect((screen.getByRole('button', { name: '取消' }) as HTMLButtonElement).disabled).toBe(true)

    await act(async () => resolveConfirm?.())
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('stays open and reports a failed confirmation', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <ConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={() => Promise.reject(new Error('清理失败，请稍后重试'))}
      />,
    )
    await user.click(screen.getByRole('button', { name: '确认' }))

    expect(onClose).not.toHaveBeenCalled()
    expect((await screen.findByRole('alert')).textContent).toContain('清理失败，请稍后重试')
  })

  it('stays a centered GlassDialog even on mobile viewports', () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 639px)' || query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))

    render(<ConfirmDialog isOpen onClose={vi.fn()} onConfirm={vi.fn()} title="确认删除？" />)

    const dialog = screen.getByRole('alertdialog')
    expect(dialog.hasAttribute('data-glass-host')).toBe(true)
    expect(dialog.getAttribute('data-glass-elevation')).toBe('sheet')
    expect(document.querySelector('.rd-drawer')).toBeNull()
  })
})

describe('Modal responsive mobile drawer', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 639px)' || query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  })

  afterEach(() => {
    document.body.style.overflow = ''
    vi.restoreAllMocks()
  })

  it('renders a rounded bottom drawer on mobile viewports with accessible dialog semantics', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <Modal
        isOpen
        onClose={onClose}
        title="材料与计算详情"
        size="xl"
        footer={<button type="button">完成</button>}
      >
        <p>材料缺口说明</p>
      </Modal>,
    )

    const dialog = screen.getByRole('dialog')
    expect(dialog.classList.contains('rd-drawer')).toBe(true)
    expect(dialog.classList.contains('la-pluma-rd-sheet--tall')).toBe(true)
    expect(document.getElementById(dialog.getAttribute('aria-labelledby') || '')?.textContent).toBe('材料与计算详情')
    expect(document.getElementById(dialog.getAttribute('aria-describedby') || '')?.textContent).toContain('材料缺口说明')

    await user.click(screen.getByRole('button', { name: '关闭对话框' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('does not mount drawer content into the DOM when initially closed', () => {
    render(
      <Modal isOpen={false} onClose={vi.fn()} title="隐藏表单">
        <p>未打开的内容</p>
      </Modal>,
    )

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body.textContent).not.toContain('未打开的内容')
  })

  it('blocks Escape and close button dismissal when dismissible is false', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <Modal isOpen onClose={onClose} title="处理中" dismissible={false}>
        <p>请稍候</p>
      </Modal>,
    )

    expect((screen.getByRole('button', { name: '关闭对话框' }) as HTMLButtonElement).disabled).toBe(true)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(onClose).not.toHaveBeenCalled())
  })

  it('supports opting alertdialog modals into drawer presentation on mobile', () => {
    render(
      <Modal isOpen onClose={vi.fn()} title="需要访问令牌" role="alertdialog" mobilePresentation="drawer">
        <p>请输入令牌</p>
      </Modal>,
    )

    const dialog = screen.getByRole('alertdialog')
    expect(dialog.classList.contains('rd-drawer')).toBe(true)
  })

  it('fully closes and unmounts on a single close action when controlled', async () => {
    const user = userEvent.setup()

    function ControlledSheet() {
      const [open, setOpen] = useState(true)
      return (
        <Modal isOpen={open} onClose={() => setOpen(false)} title="设置专精目标">
          {open ? (
            <div>
              <p>技能表单</p>
              <button type="button" onClick={() => setOpen(false)}>保存目标</button>
            </div>
          ) : null}
        </Modal>
      )
    }

    const first = render(<ControlledSheet />)
    expect(screen.getByRole('dialog', { name: '设置专精目标' })).not.toBeNull()

    await user.click(screen.getByRole('button', { name: '关闭对话框' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 1500 })
    first.unmount()

    render(<ControlledSheet />)
    await user.click(screen.getByRole('button', { name: '保存目标' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 1500 })
  })
})
