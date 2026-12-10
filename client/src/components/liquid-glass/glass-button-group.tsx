'use client'

import { Toolbar, ToolbarButton } from '@ui-sdk/react/toolbar'
import { createContext, useContext, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react'
import type { GlassTempo } from './engine'
import { GlassLayer, GlassSwap, type GlassMaterial } from './glass-layer'

export type GlassButtonGroupSize = 'sm' | 'md' | 'lg'

export type GlassButtonGroupProps = {
  children?: ReactNode
  size?: GlassButtonGroupSize
  material?: GlassMaterial
  tint?: number
  disabled?: boolean
  loop?: boolean
  tempo?: GlassTempo
  className?: string
} & Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'className'>

export type GlassButtonGroupItemProps = {
  children?: ReactNode
  className?: string
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'>

const GroupSize = createContext<GlassButtonGroupSize>('md')
const pads: Record<GlassButtonGroupSize, string> = { sm: 'p-0.5', md: 'p-1', lg: 'p-1' }
const items: Record<GlassButtonGroupSize, string> = {
  sm: 'h-7 min-w-7 gap-1.5 px-3 text-[13px] [&_svg]:size-3.5',
  md: 'h-8 min-w-8 gap-2 px-3.5 text-sm [&_svg]:size-4',
  lg: 'h-10 min-w-10 gap-2 px-4.5 text-[15px] [&_svg]:size-[18px]',
}
const fallback: Record<GlassMaterial, string> = {
  clear: 'border border-black/10 bg-white/60 text-neutral-900 shadow-sm backdrop-blur-md dark:border-white/15 dark:bg-white/10 dark:text-white data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900',
  tinted: '',
}

export function GlassButtonGroup({ children, size = 'md', material = 'tinted', tint, disabled, loop, tempo, className = '', ...rest }: GlassButtonGroupProps) {
  const white = material === 'tinted' && !/(^|\s)!?bg-/.test(className) ? 'bg-white text-neutral-900' : ''
  const corners = /(^|\s)!?rounded-/.test(className) ? '' : 'rounded-full'
  return (
    <Toolbar
      orientation="horizontal"
      disabled={disabled}
      loop={loop}
      data-glass-host=""
      data-glass-tempo={tempo}
      className={`inline-flex shrink-0 items-center ${corners} ${pads[size]} font-semibold whitespace-nowrap select-none ${fallback[material]} ${white} ${className}`}
      {...rest}
    >
      <GlassLayer material={material} tint={tint} />
      <GroupSize.Provider value={size}>{children}</GroupSize.Provider>
    </Toolbar>
  )
}

export function GlassButtonGroupItem({ children, className = '', type = 'button', ...rest }: GlassButtonGroupItemProps) {
  const size = useContext(GroupSize)
  const classes = `inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full ${items[size]} outline-none focus-visible:ring-2 focus-visible:ring-[#3291FF] disabled:pointer-events-none disabled:opacity-40 aria-disabled:pointer-events-none aria-disabled:opacity-40 [&_svg]:shrink-0`
  return (
    <ToolbarButton type={type} className={`${classes} ${className}`} {...rest}>
      <GlassSwap>{children}</GlassSwap>
    </ToolbarButton>
  )
}

export default GlassButtonGroup
