import { useState } from 'react'
import { KeyRound, LockKeyhole } from '@/icons'
import { Button, Card, CardContent, Checkbox, Input } from './common'
import PasswordInput from './PasswordInput'
import SmoothCollapse from './common/SmoothCollapse'
import ThemeToggle from './ThemeToggle'
import AsciiFieldBackdrop from './backgrounds/AsciiFieldBackdrop'
import { useAuthStore } from '@/state'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import { brandMarkUrl } from '@/utils/brandAssets'

export default function LoginPage() {
  const resolvedTheme = useResolvedTheme()
  const pending = useAuthStore(s => s.pending)
  const storeError = useAuthStore(s => s.error)
  const clearError = useAuthStore(s => s.clearError)
  const login = useAuthStore(s => s.login)
  const check = useAuthStore(s => s.check)

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(true)
  const [showRecoveryTip, setShowRecoveryTip] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const displayError = localError || storeError

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pending) return
    setLocalError(null)
    clearError()

    const trimmedUser = username.trim()
    if (!trimmedUser || !password) {
      setLocalError('请输入用户名和密码')
      return
    }
    const ok = await login({ username: trimmedUser, password, rememberMe })
    if (ok) {
      setPassword('')
    }
  }

  return (
    <div className="la-pluma-login-shell">
      <div className="desktop-titlebar" aria-hidden="true" />
      <AsciiFieldBackdrop />

      <div className="la-pluma-login-topbar">
        <ThemeToggle />
      </div>

      <main className="la-pluma-login-main">
        <div className="la-pluma-login-card-wrap">
          <Card smoothCorners padding="none" className="la-pluma-login-card">
            <CardContent className="la-pluma-login-body">
              <div className="la-pluma-login-brand">
                <span className="la-pluma-login-logo-ring" aria-hidden="true">
                  <img src={brandMarkUrl(resolvedTheme)} alt="" width={44} height={44} className="la-pluma-brand-mark" />
                </span>
                <div className="la-pluma-login-heading">
                  <h1 className="text-xl font-semibold tracking-tight text-primary">
                    登录 La Pluma
                  </h1>
                  <p className="mt-1 text-xs leading-5 text-secondary">
                    使用你的 La Pluma 项目账号登录
                  </p>
                </div>
              </div>

              <form className="space-y-4" onSubmit={e => void handleSubmit(e)}>
                <Input
                  label="用户名"
                  name="username"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoFocus
                  value={username}
                  onChange={next => {
                    setUsername(next)
                    setLocalError(null)
                    if (storeError) clearError()
                  }}
                  placeholder="请输入用户名"
                  disabled={pending}
                />

                <PasswordInput
                  label="密码"
                  name="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={next => {
                    setPassword(next)
                    setLocalError(null)
                    if (storeError) clearError()
                  }}
                  placeholder="请输入密码"
                  disabled={pending}
                />

                <div className="flex items-center justify-between gap-2">
                  <Checkbox
                    label="保持登录（30 天）"
                    checked={rememberMe}
                    onChange={setRememberMe}
                    disabled={pending}
                  />
                  <button
                    type="button"
                    className="la-pluma-text-link"
                    onClick={() => setShowRecoveryTip(v => !v)}
                  >
                    忘记密码？
                  </button>
                </div>

                <SmoothCollapse open={showRecoveryTip}>
                  {showRecoveryTip && (
                    <div className="surface-soft rounded-[var(--app-radius-md)] border border-[var(--app-border)] p-3 text-xs leading-5 text-secondary">
                      <p className="font-medium text-primary">本地命令行重置密码</p>
                      <p className="mt-1 text-tertiary">在宿主机 `go/` 目录执行：</p>
                      <code className="mt-1 block overflow-x-auto rounded-[var(--app-radius-sm)] bg-[var(--app-surface-muted)] px-2 py-1 font-mono text-[11px] text-primary">
                        go run ./cmd/tools reset-password -username 用户名 -password 新密码
                      </code>
                    </div>
                  )}
                </SmoothCollapse>

                {displayError && (
                  <div className="status-danger rounded-[var(--app-radius-md)] px-3 py-2 text-xs leading-5" role="alert">
                    <div className="flex items-center justify-between gap-2">
                      <span>{displayError}</span>
                      {storeError?.includes('无法连接') && (
                        <Button type="button" size="sm" variant="ghost" onClick={() => void check()}>
                          重试
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                <Button
                  type="submit"
                  variant="primary"
                  liquid
                  fullWidth
                  loading={pending}
                  loadingText="登录中"
                  disabled={pending || !username.trim() || !password}
                  icon={<KeyRound size={16} aria-hidden="true" />}
                >
                  登录
                </Button>
              </form>

              <div className="la-pluma-login-footnote">
                <LockKeyhole size={13} aria-hidden="true" />
                <span>{rememberMe ? '当前设备将保持 30 天登录态' : '仅在本次浏览器会话期间保持登录'}</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  )
}
