import { AlertCircle, X } from '@/icons'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/glass'
import Button from './Button'
import CjkText from './CjkText'

interface ModalProps {
  isOpen: boolean
  onClose: () => void
  title?: string
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
  closeOnOverlay?: boolean
  showClose?: boolean
  dismissible?: boolean
  role?: 'dialog' | 'alertdialog'
  ariaLabel?: string
}

interface ConfirmDialogProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: () => void | boolean | Promise<void | boolean>
  title?: string
  message?: ReactNode
  confirmText?: string
  cancelText?: string
  variant?: 'danger' | 'primary' | 'success'
}

const SIZE_WIDTH: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'w-[min(28rem,calc(100%-2rem))]',
  md: 'w-[min(32rem,calc(100%-2rem))]',
  lg: 'w-[min(42rem,calc(100%-2rem))]',
  xl: 'w-[min(56rem,calc(100%-2rem))]',
}

/**
 * The application's dialog. The panel is the registry's `GlassDialog` (a pane of
 * glass that rises over the page and bends it); this wrapper keeps the props the
 * app already uses — controlled `isOpen`, title/footer slots, four widths, an
 * alert-dialog role and the safe initial focus.
 */
export function Modal({
  isOpen,
  onClose,
  title,
  children,
  footer,
  size = 'md',
  closeOnOverlay = true,
  showClose = true,
  dismissible = true,
  role = 'dialog',
  ariaLabel,
}: ModalProps) {
  const titleId = useId()
  const descriptionId = useId()
  const bodyRef = useRef<HTMLDivElement>(null)
  const alert = role === 'alertdialog'

  return (
    <GlassDialog
      open={isOpen}
      onOpenChange={(open: boolean) => {
        if (!open) onClose()
      }}
      alert={alert}
      dismissible={dismissible}
      closeOnOutsidePress={closeOnOverlay && dismissible}
    >
      <GlassDialogContent
        initialFocus="auto"
        aria-labelledby={title ? titleId : undefined}
        // Also carry the title as a label: the SDK presents the pane in the top
        // layer, and some assistive tooling resolves that id reference to an
        // empty name there. The id reference still wins where it resolves.
        aria-label={title || ariaLabel || '对话框'}
        aria-describedby={descriptionId}
        className={`max-h-[calc(100dvh-2rem)] gap-0 p-0 ${SIZE_WIDTH[size]} bg-[var(--app-surface-muted)]`}
        tint={0.86}
        blur={14}
      >
        {(title || showClose) && (
          <div className="flex min-h-14 items-center justify-between gap-4 px-5 py-3 shadow-[inset_0_-1px_0_var(--app-border)] sm:px-6">
            {title
              ? <GlassDialogTitle id={titleId} className="min-w-0 text-base font-semibold text-primary sm:text-lg"><CjkText>{title}</CjkText></GlassDialogTitle>
              : <span />}
            {showClose && (
              <GlassDialogClose
                className="h-8 w-8 shrink-0 rounded-full px-0 text-current/70 hover:text-current"
                disabled={!dismissible}
                title="关闭对话框"
                aria-label="关闭对话框"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </GlassDialogClose>
            )}
          </div>
        )}

        {/* Long content scrolls in its own box: the pane itself never scrolls. */}
        <div ref={bodyRef} id={descriptionId} className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
          {children}
        </div>

        {footer && (
          <GlassDialogFooter className="mt-0 flex-wrap items-center gap-4 px-5 py-4 shadow-[inset_0_1px_0_var(--app-border)] sm:px-6">
            {footer}
          </GlassDialogFooter>
        )}
      </GlassDialogContent>
    </GlassDialog>
  )
}

function getConfirmErrorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : '操作失败，请重试'
}

export function ConfirmDialog({
  isOpen,
  onClose,
  onConfirm,
  title = '确认操作',
  message,
  confirmText = '确认',
  cancelText = '取消',
  variant = 'danger',
}: ConfirmDialogProps) {
  const [isPending, setIsPending] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (isOpen) setError('')
    else setIsPending(false)
  }, [isOpen])

  const handleClose = () => {
    if (!isPending) onClose()
  }

  const handleConfirm = async () => {
    if (isPending) return
    setError('')
    setIsPending(true)
    try {
      const result = await onConfirm()
      if (result !== false) onClose()
    } catch (confirmError) {
      setError(getConfirmErrorMessage(confirmError))
    } finally {
      setIsPending(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={title}
      role="alertdialog"
      size="sm"
      dismissible={!isPending}
      closeOnOverlay={!isPending}
      showClose={false}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={handleClose}
            disabled={isPending}
            autoFocus
            data-autofocus
          >
            {cancelText}
          </Button>
          <Button
            variant={variant}
            onClick={() => void handleConfirm()}
            loading={isPending}
            loadingText="处理中..."
          >
            {confirmText}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {message && <div className="text-sm leading-6 text-secondary">{message}</div>}
        {error && (
          <div role="alert" className="status-danger flex items-start gap-2 rounded-lg px-3 py-2 text-sm leading-5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </div>
    </Modal>
  )
}
