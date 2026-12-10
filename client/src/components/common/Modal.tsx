import { AlertCircle, X } from '@/icons'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogFooter, GlassDialogTitle } from '@/components/glass'
import {
  RoundedDrawer,
  RoundedDrawerBody,
  RoundedDrawerClose,
  RoundedDrawerContent,
  RoundedDrawerTitle,
  RoundedDrawerVirtualKeyboardProvider,
} from '@/components/rounded-drawer'
import { useMobileSheet } from '@/hooks/useMobileSheet'
import Button from './Button'
import CjkText from './CjkText'
import SmoothCollapse from './SmoothCollapse'

interface ModalProps {
  isOpen: boolean; onClose: () => void; title?: string; children: ReactNode; footer?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'; closeOnOverlay?: boolean; showClose?: boolean; dismissible?: boolean
  role?: 'dialog' | 'alertdialog'; ariaLabel?: string
  mobilePresentation?: 'drawer' | 'dialog'
}

interface ConfirmDialogProps {
  isOpen: boolean; onClose: () => void; onConfirm: () => void | boolean | Promise<void | boolean>
  title?: string; message?: ReactNode; confirmText?: string; cancelText?: string; variant?: 'danger' | 'primary' | 'success'
}

const SIZE_WIDTH: Record<NonNullable<ModalProps['size']>, string> = {
  sm: '!w-[min(24rem,calc(100%-2rem))]', md: '', lg: '!w-[min(36rem,calc(100%-2rem))]', xl: '!w-[min(48rem,calc(100%-2rem))]',
}

export function Modal({
  isOpen, onClose, title, children, footer, size = 'md', closeOnOverlay = true, showClose = true,
  dismissible = true, role = 'dialog', ariaLabel, mobilePresentation,
}: ModalProps) {
  const titleId = useId(), descriptionId = useId(), bodyRef = useRef<HTMLDivElement>(null)
  const isTouchPrimary = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true
  const isMobileSheet = useMobileSheet()
  const resolvedMobilePresentation = mobilePresentation ?? (role === 'alertdialog' ? 'dialog' : 'drawer')

  if (resolvedMobilePresentation === 'drawer' && isMobileSheet) {
    return (
      <RoundedDrawer
        open={isOpen}
        modal
        disablePointerDismissal={!closeOnOverlay || !dismissible}
        onOpenChange={(open, details) => {
          if (open) return
          if (!dismissible) {
            details.cancel()
            return
          }
          if (!closeOnOverlay && details.reason === 'outside-press') {
            details.cancel()
            return
          }
          onClose()
        }}
      >
        <RoundedDrawerVirtualKeyboardProvider>
          <RoundedDrawerContent
            portalProps={{ keepMounted: false }}
            role={role}
            aria-labelledby={title ? titleId : undefined}
            aria-label={title ? undefined : (ariaLabel || '对话框')}
            aria-describedby={descriptionId}
            className={`la-pluma-rd-sheet${size === 'lg' || size === 'xl' ? ' la-pluma-rd-sheet--tall' : ''}`}
          >
            {dismissible && <div className="la-pluma-rd-handle" aria-hidden="true" />}
            {(title || showClose) && (
              <div className="la-pluma-rd-header">
                {title ? (
                  <RoundedDrawerTitle id={titleId} className="min-w-0 text-[17px] leading-[22px] font-semibold text-pretty">
                    <CjkText>{title}</CjkText>
                  </RoundedDrawerTitle>
                ) : <span />}
                {showClose && (
                  <RoundedDrawerClose
                    className="la-pluma-rd-close"
                    disabled={!dismissible}
                    title="关闭对话框"
                    aria-label="关闭对话框"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </RoundedDrawerClose>
                )}
              </div>
            )}
            <RoundedDrawerBody id={descriptionId} ref={bodyRef} className="la-pluma-rd-body">
              <div className="la-pluma-rd-body-inner">{children}</div>
            </RoundedDrawerBody>
            {footer && (
              <div className="la-pluma-rd-footer">
                {footer}
              </div>
            )}
          </RoundedDrawerContent>
        </RoundedDrawerVirtualKeyboardProvider>
      </RoundedDrawer>
    )
  }

  return (
    <GlassDialog open={isOpen} onOpenChange={(open: boolean) => { if (!open) onClose() }} alert={role === 'alertdialog'} dismissible={dismissible} closeOnOutsidePress={closeOnOverlay && dismissible}>
      <GlassDialogContent
        initialFocus={isTouchPrimary ? 'content' : 'auto'}
        aria-labelledby={title ? titleId : undefined}
        aria-label={title || ariaLabel || '对话框'}
        aria-describedby={descriptionId}
        className={SIZE_WIDTH[size]}
      >
        {(title || showClose) && (
          <div className="flex items-start justify-between gap-4">
            {title ? <GlassDialogTitle id={titleId} className="min-w-0"><CjkText>{title}</CjkText></GlassDialogTitle> : <span />}
            {showClose && (
              <GlassDialogClose className="!h-8 !w-8 shrink-0 !rounded-full !px-0 text-current/70 hover:text-current" disabled={!dismissible} title="关闭对话框" aria-label="关闭对话框">
                <X className="h-4 w-4" aria-hidden="true" />
              </GlassDialogClose>
            )}
          </div>
        )}
        <div id={descriptionId} ref={bodyRef} className="app-scroll-stable min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer && <GlassDialogFooter className="mt-0">{footer}</GlassDialogFooter>}
      </GlassDialogContent>
    </GlassDialog>
  )
}

export function ConfirmDialog({
  isOpen, onClose, onConfirm, title = '确认操作', message, confirmText = '确认', cancelText = '取消', variant = 'danger',
}: ConfirmDialogProps) {
  const [isPending, setIsPending] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { if (isOpen) setError(''); else setIsPending(false) }, [isOpen])

  const handleClose = () => { if (!isPending) onClose() }
  const handleConfirm = async () => {
    if (isPending) return
    setError(''); setIsPending(true)
    try {
      if (await onConfirm() !== false) onClose()
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '操作失败，请重试')
    } finally { setIsPending(false) }
  }

  return (
    <Modal
      isOpen={isOpen} onClose={handleClose} title={title} role="alertdialog" size="sm"
      dismissible={!isPending} closeOnOverlay={!isPending} showClose={false}
      footer={
        <>
          <Button variant="secondary" onClick={handleClose} disabled={isPending} autoFocus data-autofocus>{cancelText}</Button>
          <Button variant={variant} onClick={() => void handleConfirm()} loading={isPending} loadingText="处理中...">{confirmText}</Button>
        </>
      }
    >
      <div>
        {message && <div className="text-sm leading-6 text-secondary">{message}</div>}
        <SmoothCollapse open={Boolean(error)}>
          {error && (
            <div role="alert" className="status-danger mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-sm leading-5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </SmoothCollapse>
      </div>
    </Modal>
  )
}
