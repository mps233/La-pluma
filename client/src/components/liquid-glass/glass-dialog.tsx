'use client'

import { AlertDialog, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogTitle, type AlertDialogProps } from '@ui-sdk/react/alert-dialog'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle, type DialogProps } from '@ui-sdk/react/dialog'
import { Children, createContext, useContext, useMemo, type ButtonHTMLAttributes, type ComponentProps, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { GlassCard, type GlassCardProps } from './glass-card'
import type { GlassOptics } from './glass-layer'

export type GlassDialogProps = (Omit<DialogProps, 'presentation'> & { alert?: false }) | (AlertDialogProps & { alert: true })
export type GlassDialogContentProps = {
  children?: ReactNode
  className?: string
  dim?: number
  tint?: number
  blur?: number
} & Pick<GlassCardProps, 'optics'> & Omit<ComponentProps<typeof DialogContent>, 'children' | 'className' | 'render'>
export type GlassDialogCloseProps = {
  variant?: 'quiet' | 'solid' | 'destructive'
  className?: string
} & Omit<ComponentProps<typeof DialogClose>, 'className' | 'render'>

const PANE: GlassOptics = { borderColor: '#000000', borderAlpha: 0.08, borderWidth: 0.3, frostMix: 0.89, frostEdge: 1.15, bendDepth: 0.7, bendCurve: 12 }
const PANE_DARK = { tintColor: '#000000', borderColor: '#ffffff', borderAlpha: 0.79 }
const MOTION = '[transition:opacity_.2s_ease-out,scale_.6s_linear(0,0.094,0.303,0.54,0.752,0.914,1.02,1.076,1.094,1.089,1.07,1.048,1.027,1.011,1,0.993,0.991,0.991,0.993,0.995,1)] data-[starting-style]:scale-[0.92] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:[transition:opacity_.15s_cubic-bezier(0.23,1,0.32,1),scale_.15s_cubic-bezier(0.23,1,0.32,1)] motion-reduce:scale-100!'
const PANE_LAYOUT = 'flex-col gap-4 rounded-[38px] px-[22px] pt-[23px] pb-3.5'
const WIDTH = { dialog: 'w-[min(28rem,calc(100%-2rem))]', alert: 'w-[min(20rem,calc(100%-2rem))]' }
const ACTION = 'inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-[15px] font-semibold whitespace-nowrap outline-none transition-[background-color,scale] duration-150 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3291FF] active:scale-[0.97] motion-reduce:active:scale-100 disabled:cursor-not-allowed disabled:opacity-40 data-[pending]:opacity-60 [&_svg]:size-4 [&_svg]:shrink-0'
const LOOK = {
  quiet: 'bg-current/10 hover:bg-current/15',
  solid: 'bg-[#0088ff] text-white hover:brightness-95 group-data-[glass-tone=dark]/glass:bg-[#0091ff] group-data-[glass-tone=dark]/glass:hover:brightness-110',
  destructive: 'bg-neutral-900/10 text-[#ff383c] hover:bg-neutral-900/15 group-data-[glass-tone=dark]/glass:bg-white/10 group-data-[glass-tone=dark]/glass:text-[#ff4245] group-data-[glass-tone=dark]/glass:hover:bg-white/15',
}
const DIALOG = { Backdrop: DialogBackdrop, Content: DialogContent, Title: DialogTitle, Close: DialogClose }
const ALERT: typeof DIALOG = { Backdrop: AlertDialogBackdrop, Content: AlertDialogContent, Title: AlertDialogTitle, Close: AlertDialogClose }
const Parts = createContext(DIALOG)
const Modal = createContext<DialogProps['modal']>(true)

export function GlassDialog(props: GlassDialogProps) {
  if (props.alert) {
    const { alert: _, children, ...options } = props
    return <AlertDialog {...options}><Parts.Provider value={ALERT}>{children}</Parts.Provider></AlertDialog>
  }
  const { alert: _, children, modal = true, ...options } = props
  return <Dialog modal={modal} {...options}><Modal.Provider value={modal}>{children}</Modal.Provider></Dialog>
}

export function GlassDialogContent({ children, className = '', dim = 0.3, tint = 0.6, blur = 10.25, optics, inline = false, onKeyDown, ...rest }: GlassDialogContentProps) {
  const modal = useContext(Modal)
  const parts = useContext(Parts)
  const { Backdrop, Content } = parts
  const glass = useMemo<GlassOptics>(
    () => ({ ...PANE, ...optics, dark: { ...PANE_DARK, ...(optics?.borderColor ? { borderColor: optics.borderColor } : null), ...(optics?.borderAlpha !== undefined ? { borderAlpha: optics.borderAlpha } : null), ...optics?.dark } }),
    [optics],
  )
  const place = inline ? 'absolute z-50' : 'fixed'
  const within = inline ? 'max-h-[calc(100%-2rem)]' : 'max-h-[calc(100dvh-2rem)]'
  return (
    <>
      {modal !== false && dim > 0 && (
        <Backdrop
          data-glass-skip=""
          className={`${place} inset-0 m-0 size-auto border-0 bg-black/(--glass-dialog-dim) p-0 transition-opacity duration-200 ease-out data-[ending-style]:opacity-0 data-[ending-style]:duration-150 data-[starting-style]:opacity-0`}
          style={{ '--glass-dialog-dim': `${Math.min(1, dim) * 100}%` } as CSSProperties}
        />
      )}
      <Content
        data-glass-skip=""
        inline={inline}
        onKeyDown={(event) => {
          if (event.metaKey && event.key === '.') {
            event.preventDefault()
            event.currentTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
          }
          onKeyDown?.(event)
        }}
        render={<GlassCard tint={tint} blur={blur} optics={glass} className={`group/glass ${place} inset-0 m-auto flex h-fit ${within} ${WIDTH[parts === ALERT ? 'alert' : 'dialog']} ${PANE_LAYOUT} overflow-visible! text-[15px] outline-none ${MOTION} ${className}`} />}
        {...rest}
      >
        <span aria-hidden className="pointer-events-none absolute inset-0 -z-[3] rounded-[inherit] shadow-[0_28px_70px_rgb(0_0_0/0.16)]" />
        {children}
      </Content>
    </>
  )
}

export function GlassDialogTitle({ className = '', ...rest }: { className?: string } & Omit<ComponentProps<typeof DialogTitle>, 'className' | 'render'>) {
  const { Title } = useContext(Parts)
  return <Title className={`text-[17px] leading-[22px] font-semibold text-pretty ${className}`} {...rest} />
}

export function GlassDialogFooter({ className = '', stack, children, ...rest }: { className?: string; stack?: boolean } & Omit<HTMLAttributes<HTMLDivElement>, 'className'>) {
  const stacked = stack ?? Children.toArray(children).length > 2
  const layout = stacked ? 'flex-col-reverse' : 'flex-wrap-reverse *:grow *:basis-[calc(50%-5px)]'
  return <div className={`-mx-2 mt-2.5 flex gap-2.5 ${layout} ${className}`} {...rest}>{children}</div>
}

export function GlassDialogClose({ variant = 'quiet', className = '', type, action, ...rest }: GlassDialogCloseProps) {
  const { Close } = useContext(Parts)
  const look = `${ACTION} ${LOOK[variant]} ${className}`
  if (type === 'submit') return <button data-glass-pick="" type="submit" className={look} {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)} />
  return <Close data-glass-pick="" action={action} className={look} {...rest} />
}

export default GlassDialog
