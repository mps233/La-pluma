import { useState } from 'react'
import { KeyRound, LockKeyhole, ShieldCheck } from '@/icons'
import { Button, Card, CardContent, Input } from './common'
import ThemeToggle from './ThemeToggle'
import AsciiFieldBackdrop from './backgrounds/AsciiFieldBackdrop'
import { useAuthStore } from '@/state'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import { brandMarkUrl } from '@/utils/brandAssets'

export default function LoginPage() {
  const resolvedTheme = useResolvedTheme()
  const initialized = useAuthStore(s => s.initialized)
  const pending = useAuthStore(s => s.pending)
  const storeError = useAuthStore(s => s.error)
  const clearError = useAuthStore(s => s.clearError)
  const login = useAuthStore(s => s.login)
  const setup = useAuthStore(s => s.setup)
  const check = useAuthStore(s => s.check)

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  const isSetup = !initialized
  const displayError = localError || storeError

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pending) return
    setLocalError(null)
    clearError()

    const trimmedUser = username.trim()
    if (trimmedUser.length < 2 || trimmedUser.length > 32) {
      setLocalError('用户名需要 2–32 个字符')
      return
    }
    if (/\s/.test(trimmedUser)) {
      setLocalError('用户名不能包含空格')
      return
    }
    if (password.length < 6 || password.length > 128) {
      setLocalError('密码长度需要 6–128 个字符')
      return
    }
    if (isSetup) {
      if (password !== confirmPassword) {
        setLocalError('两次输入的密码不一致')
        return
      }
      const ok = await setup(trimmedUser, password)
      if (ok) {
        setPassword('')
        setConfirmPassword('')
      }
      return
    }
    const ok = await login(trimmedUser, password)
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
                    {isSetup ? '创建 La Pluma 账号' : '登录 La Pluma'}
                  </h1>
                  <p className="mt-1 text-xs leading-5 text-secondary">
                    {isSetup
                      ? '首次使用请设置项目管理员账号，登录后可绑定一个或多个森空岛账号。'
                      : '使用项目账号密码登录以管理自动化任务与森空岛账号。'}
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
                  placeholder={isSetup ? '2–32 位字符，不含空格' : '请输入用户名'}
                  disabled={pending}
                />

                <Input
                  label="密码"
                  name="password"
                  type="password"
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={password}
                  onChange={next => {
                    setPassword(next)
                    setLocalError(null)
                    if (storeError) clearError()
                  }}
                  placeholder={isSetup ? '至少 6 位字符' : '请输入密码'}
                  disabled={pending}
                />

                {isSetup && (
                  <Input
                    label="确认密码"
                    name="confirm-password"
                    type="password"
                    autoComplete="new-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={confirmPassword}
                    onChange={next => {
                      setConfirmPassword(next)
                      setLocalError(null)
                      if (storeError) clearError()
                    }}
                    placeholder="请再次输入密码"
                    disabled={pending}
                  />
                )}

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
                  fullWidth
                  loading={pending}
                  loadingText={isSetup ? '创建中' : '登录中'}
                  disabled={pending || !username.trim() || !password || (isSetup && !confirmPassword)}
                  icon={isSetup ? <ShieldCheck size={16} aria-hidden="true" /> : <KeyRound size={16} aria-hidden="true" />}
                >
                  {isSetup ? '创建并登录' : '登录'}
                </Button>
              </form>

              <div className="la-pluma-login-footnote">
                <LockKeyhole size={13} aria-hidden="true" />
                <span>会话登录状态将在当前设备保持 30 天</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  )
}
