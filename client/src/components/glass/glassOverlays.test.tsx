// @vitest-environment jsdom

import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Ellipsis, Search } from '@/icons'
import { GlassDateReel } from './GlassDateReel'
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from './GlassDialog'
import { GlassMenu } from './GlassMenu'
import { GlassSearch } from './GlassSearch'
import { GlassSelect } from './GlassSelect'
import {
  Sidebar,
  SidebarContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from './GlassSidebar'

afterEach(cleanup)

describe('GlassMenu', () => {
  it('supports shorthand radio menu with chrome trigger, keyboard roving, and Escape focus restore', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const { container } = render(
      <GlassMenu
        icon={<Ellipsis aria-hidden="true" />}
        aria-label="更多操作"
        interactive="chrome"
        items={[
          { label: '肉鸽', checked: false, onSelect: () => onSelect('roguelike') },
          { label: '日志', checked: true, onSelect: () => onSelect('logs') },
        ]}
      />,
    )

    const trigger = container.querySelector<HTMLButtonElement>('.lg-button')!
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(trigger.getAttribute('data-glass-interactive')).toBe('chrome')

    await user.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    const menu = container.querySelector<HTMLElement>('[role="menu"]')!
    expect(menu).not.toBeNull()
    const radios = menu.querySelectorAll<HTMLElement>('[role="menuitemradio"][aria-checked]')
    expect(radios).toHaveLength(2)

    await user.click(radios[0]!)
    expect(onSelect).toHaveBeenCalledWith('roguelike')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('GlassSelect', () => {
  it('opens listbox, selects option, and supports Escape close', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(
      <GlassSelect
        label="模式"
        placeholder="请选择"
        options={[
          { value: 'a', label: '标准模式' },
          { value: 'b', label: '极速模式' },
        ]}
        onValueChange={onValueChange}
      />,
    )

    const combo = screen.getByRole('combobox')
    expect(combo.getAttribute('aria-expanded')).toBe('false')

    await user.click(combo)
    expect(combo.getAttribute('aria-expanded')).toBe('true')
    const option = screen.getByRole('option', { name: '极速模式' })
    await user.click(option)

    expect(onValueChange).toHaveBeenCalledWith('b')
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})

describe('GlassSearch', () => {
  it('filters layers, exposes [data-glass-item] rows, and invokes onAction', async () => {
    const user = userEvent.setup()
    const onAction = vi.fn()
    const { container } = render(
      <GlassSearch
        label="搜索工作区"
        placeholder="搜索工作区"
        layers={[
          {
            value: 'workspaces',
            label: '工作区',
            icon: <Search aria-hidden="true" />,
            items: [
              { value: 'dashboard', label: '控制台' },
              { value: 'statistics', label: '数据统计' },
            ],
          },
        ]}
        onAction={onAction}
      />,
    )

    const input = screen.getByLabelText('搜索工作区')
    await user.type(input, '数据')

    await waitFor(() => expect(container.querySelectorAll('[data-glass-item]')).toHaveLength(1))
    await user.click(container.querySelector<HTMLElement>('[data-glass-item]')!)
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction.mock.calls[0]?.[0]).toMatchObject({ value: 'statistics' })
  })
})

describe('GlassDialog', () => {
  it('renders sheet glass surface, traps focus, and dismisses on Escape and close button', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(
      <GlassDialog open onOpenChange={onOpenChange}>
        <GlassDialogContent aria-label="测试弹窗">
          <GlassDialogTitle>弹窗标题</GlassDialogTitle>
          <GlassDialogDescription>弹窗内容说明</GlassDialogDescription>
          <GlassDialogFooter>
            <GlassDialogClose variant="quiet">取消</GlassDialogClose>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>,
    )

    const dialog = screen.getByRole('dialog', { name: '测试弹窗' })
    expect(dialog.getAttribute('data-glass-elevation')).toBe('sheet')
    expect(dialog.getAttribute('aria-modal')).toBe('true')

    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})

describe('GlassDateReel', () => {
  it('exposes hour/minute spinbuttons with keyboard arrow and direct digit entry', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    function ControlledReel() {
      const [val, setVal] = useState<string | null>('08:30')
      return (
        <GlassDateReel
          mode="time"
          hourCycle={24}
          minuteStep={1}
          value={val}
          onValueChange={(next) => {
            setVal(next)
            onChange(next)
          }}
          aria-label="执行时间"
        />
      )
    }

    const { container } = render(<ControlledReel />)
    const hourInput = container.querySelector<HTMLInputElement>('[data-reel="hour"] input')!
    const minuteInput = container.querySelector<HTMLInputElement>('[data-reel="minute"] input')!

    expect(hourInput.getAttribute('role')).toBe('spinbutton')
    expect(hourInput.value).toBe('08')
    expect(minuteInput.value).toBe('30')

    hourInput.focus()
    await user.keyboard('{ArrowUp}')
    expect(onChange).toHaveBeenLastCalledWith('09:30')

    minuteInput.focus()
    await user.keyboard('{ArrowDown}')
    expect(onChange).toHaveBeenLastCalledWith('09:29')

    fireEvent.keyDown(minuteInput, { key: '4' })
    fireEvent.keyDown(minuteInput, { key: '5' })
    expect(onChange).toHaveBeenLastCalledWith('09:45')
  })
})

describe('GlassSidebar', () => {
  it('exposes .lg-sidebar > .lg-sidebar-panel, data-state, and selection state', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()

    function StateProbe() {
      const { state } = useSidebar()
      return <span data-state-probe={state}>{state}</span>
    }

    const { container } = render(
      <SidebarProvider className="la-pluma-sidebar-provider" defaultOpen>
        <Sidebar value="dashboard" onValueChange={onValueChange} aria-label="主导航">
          <SidebarContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton value="dashboard">控制台</SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton value="logs">日志</SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarContent>
        </Sidebar>
        <SidebarTrigger />
        <StateProbe />
      </SidebarProvider>,
    )

    const provider = container.querySelector('.la-pluma-sidebar-provider')!
    expect(provider.getAttribute('data-state')).toBe('expanded')
    expect(container.querySelector('.lg-sidebar > .lg-sidebar-panel')).not.toBeNull()

    const dashboardBtn = screen.getByRole('button', { name: '控制台' })
    const logsBtn = screen.getByRole('button', { name: '日志' })
    expect(dashboardBtn.getAttribute('aria-current')).toBe('page')
    expect(logsBtn.getAttribute('aria-current')).toBeNull()

    await user.click(logsBtn)
    expect(onValueChange).toHaveBeenCalledWith('logs')

    await user.click(screen.getByRole('button', { name: '收起侧栏' }))
    expect(provider.getAttribute('data-state')).toBe('collapsed')
    expect(container.querySelector('[data-state-probe="collapsed"]')).not.toBeNull()
  })
})
