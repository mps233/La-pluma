import { Share2, SquarePlus, X } from '@/icons'
import { Button, CjkText } from '@/components/common'
import {
  RoundedDrawer,
  RoundedDrawerBody,
  RoundedDrawerClose,
  RoundedDrawerContent,
  RoundedDrawerDescription,
  RoundedDrawerTitle,
} from '@/components/rounded-drawer'

interface IosPwaInstallDrawerProps {
  open: boolean
  logoUrl: string
  onDismiss: () => void
}

export default function IosPwaInstallDrawer({ open, logoUrl, onDismiss }: IosPwaInstallDrawerProps) {
  return (
    <RoundedDrawer
      open={open}
      modal
      onOpenChange={(next) => {
        if (!next) onDismiss()
      }}
    >
      <RoundedDrawerContent
        portalProps={{ keepMounted: false }}
        aria-labelledby="pwa-prompt-title"
        data-pwa-install-drawer=""
        className="pwa-install-drawer la-pluma-rd-sheet la-pluma-rd-sheet--compact"
      >
        <div className="la-pluma-rd-handle" aria-hidden="true" />
        <div className="la-pluma-rd-header !items-start">
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            <img src={logoUrl} alt="" width={44} height={44} aria-hidden="true" className="h-11 w-11 shrink-0" />
            <div className="min-w-0 flex-1">
              <RoundedDrawerTitle id="pwa-prompt-title" className="text-base leading-6 font-semibold text-primary">
                <CjkText>安装 La Pluma</CjkText>
              </RoundedDrawerTitle>
              <RoundedDrawerDescription className="mt-1 text-sm leading-5 text-secondary">
                添加到主屏幕后，可以像普通应用一样打开。
              </RoundedDrawerDescription>
            </div>
          </div>
          <RoundedDrawerClose
            className="la-pluma-rd-close"
            title="关闭安装引导"
            aria-label="关闭安装引导"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </RoundedDrawerClose>
        </div>

        <RoundedDrawerBody className="la-pluma-rd-body">
          <div className="la-pluma-rd-body-inner">
            <ol className="surface-soft space-y-2.5 rounded-2xl p-3.5 text-sm leading-5 text-secondary">
              <li className="flex items-center gap-2.5">
                <Share2 className="h-4 w-4 shrink-0 brand-text" aria-hidden="true" />
                <span>在 Safari 工具栏中点击“分享”</span>
              </li>
              <li className="flex items-center gap-2.5">
                <SquarePlus className="h-4 w-4 shrink-0 brand-text" aria-hidden="true" />
                <span>选择“添加到主屏幕”</span>
              </li>
            </ol>
          </div>
        </RoundedDrawerBody>

        <div className="la-pluma-rd-footer">
          <Button variant="secondary" size="md" fullWidth onClick={onDismiss}>
            稍后
          </Button>
        </div>
      </RoundedDrawerContent>
    </RoundedDrawer>
  )
}
