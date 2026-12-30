import { useState } from 'react'
import { ArrowRight, Check, ShieldCheck, Users } from '@/icons'
import { GlassSegmented } from '@/components/glass'
import { Button, Card, CardContent, Checkbox, Input } from './common'
import PasswordInput from './PasswordInput'
import ThemeToggle from './ThemeToggle'
import AsciiFieldBackdrop from './backgrounds/AsciiFieldBackdrop'
import { useAuthStore, useSklandStore } from '@/state'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'
import { brandMarkUrl } from '@/utils/brandAssets'

type SklandBindMethod = 'password' | 'token'

const BIND_METHODS: ReadonlyArray<{ value: SklandBindMethod; label: string }> = [
  { value: 'password', label: '森空岛账号密码' },
  { value: 'token', label: 'Cred / Token' },
]

export default function SetupWizard() {
  const resolvedTheme = useResolvedTheme()
  const setupStep = useAuthStore(s => s.setupStep)
  const pending = useAuthStore(s => s.pending)
  const storeError = useAuthStore(s => s.error)
  const clearError = useAuthStore(s => s.clearError)
  const setup = useAuthStore(s => s.setup)
  const finishSetupWizard = useAuthStore(s => s.finishSetupWizard)

  const sklandPending = useSklandStore(s => s.pending)
  const sklandError = useSklandStore(s => s.error)
  const clearSklandError = useSklandStore(s => s.clearError)
  const sklandLogin = useSklandStore(s => s.login)
  const saveSklandCredentials = useSklandStore(s => s.saveCredentials)

  // Step 1: admin account
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(true)
  const [localError, setLocalError] = useState<string | null>(null)

  // Step 2: optional first Skland account
  const [bindMethod, setBindMethod] = useState<SklandBindMethod>('password')
  const [skAccount, setSkAccount] = useState('')
  const [skPassword, setSkPassword] = useState('')
  const [skCred, setSkCred] = useState('')
  const [skToken, setSkToken] = useState('')
  const [skUid, setSkUid] = useState('')

  const currentStep = setupStep === 'skland' ? 2 : 1
  const displayError = currentStep === 1 ? (localError || storeError) : (localError || sklandError)

  const handleCreateAdmin = async (e: React.FormEvent) => {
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
    if (password !== confirmPassword) {
      setLocalError('两次输入的密码不一致')
      return
    }

    const ok = await setup({
      username: trimmedUser,
      displayName: displayName.trim() || undefined,
      password,
      rememberMe,
    })
    if (ok) {
      setPassword('')
      setConfirmPassword('')
    }
  }

  const handleBindSkland = async (e: React.FormEvent) => {
    e.preventDefault()
    if (sklandPending) return
    setLocalError(null)
    clearSklandError()

    if (bindMethod === 'password') {
      if (!skAccount.trim() || !skPassword) {
        setLocalError('请填写森空岛手机号和密码')
        return
      }
      const ok = await sklandLogin(skAccount.trim(), skPassword, skUid.trim() || undefined)
      if (ok) finishSetupWizard()
      return
    }
    if (!skCred.trim() || !skToken.trim()) {
      setLocalError('请填写 cred 和 token')
      return
    }
    const ok = await saveSklandCredentials(skCred.trim(), skToken.trim(), skUid.trim() || undefined, true)
    if (ok) finishSetupWizard()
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
                    {currentStep === 1 ? '初始化 La Pluma' : '关联森空岛账号'}
                  </h1>
                  <p className="mt-1 text-xs leading-5 text-secondary">
                    {currentStep === 1
                      ? '第 1 步：创建首位管理员账号。后续可在设置中创建成员账号并分配角色。'
                      : '第 2 步（可选）：绑定你的第一个森空岛账号，自动同步理智、干员与仓库。'}
                  </p>
                </div>
              </div>

              <ol className="la-pluma-setup-steps" aria-label="初始化步骤">
                <li className={`la-pluma-setup-step${currentStep === 1 ? ' is-current' : ' is-done'}`}>
                  <span className="la-pluma-setup-step-num" aria-hidden="true">
                    {currentStep > 1 ? <Check size={12} /> : '1'}
                  </span>
                  <span>创建管理员</span>
                </li>
                <li className="la-pluma-setup-step-line" aria-hidden="true" />
                <li className={`la-pluma-setup-step${currentStep === 2 ? ' is-current' : ''}`}>
                  <span className="la-pluma-setup-step-num" aria-hidden="true">2</span>
                  <span>关联森空岛</span>
                </li>
              </ol>

              {currentStep === 1 ? (
                <form className="space-y-4" onSubmit={e => void handleCreateAdmin(e)}>
                  <Input
                    label="管理员用户名"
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
                    placeholder="2–32 位字符，不含空格"
                    disabled={pending}
                  />

                  <Input
                    label="显示昵称（可选）"
                    name="display-name"
                    type="text"
                    autoComplete="nickname"
                    value={displayName}
                    onChange={setDisplayName}
                    placeholder="留空默认与用户名一致"
                    disabled={pending}
                  />

                  <PasswordInput
                    label="密码"
                    name="password"
                    autoComplete="new-password"
                    showStrength
                    value={password}
                    onChange={next => {
                      setPassword(next)
                      setLocalError(null)
                      if (storeError) clearError()
                    }}
                    placeholder="至少 6 位字符"
                    disabled={pending}
                  />

                  <PasswordInput
                    label="确认密码"
                    name="confirm-password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={next => {
                      setConfirmPassword(next)
                      setLocalError(null)
                      if (storeError) clearError()
                    }}
                    placeholder="请再次输入密码"
                    disabled={pending}
                  />

                  <Checkbox
                    label="在此设备保持登录（30 天）"
                    checked={rememberMe}
                    onChange={setRememberMe}
                    disabled={pending}
                  />

                  {displayError && (
                    <div className="status-danger rounded-[var(--app-radius-md)] px-3 py-2 text-xs leading-5" role="alert">
                      {displayError}
                    </div>
                  )}

                  <Button
                    type="submit"
                    variant="primary"
                    liquid
                    fullWidth
                    loading={pending}
                    loadingText="正在创建管理员"
                    disabled={pending || !username.trim() || !password || !confirmPassword}
                    icon={<ShieldCheck size={16} aria-hidden="true" />}
                  >
                    创建管理员并继续
                  </Button>
                </form>
              ) : (
                <div className="space-y-4">
                  <GlassSegmented
                    aria-label="森空岛绑定方式"
                    value={BIND_METHODS.findIndex(item => item.value === bindMethod)}
                    onChange={idx => {
                      const next = BIND_METHODS[idx]
                      if (next) setBindMethod(next.value)
                      setLocalError(null)
                      clearSklandError()
                    }}
                    options={BIND_METHODS.map(item => ({ label: item.label }))}
                    className="w-full"
                  />

                  <form className="space-y-3" onSubmit={e => void handleBindSkland(e)}>
                    {bindMethod === 'password' ? (
                      <>
                        <Input
                          label="森空岛手机号"
                          name="skland-account"
                          type="text"
                          autoComplete="off"
                          value={skAccount}
                          onChange={setSkAccount}
                          placeholder="鹰角网络手机号"
                          disabled={sklandPending !== null}
                        />
                        <PasswordInput
                          label="森空岛密码"
                          name="skland-password"
                          autoComplete="off"
                          value={skPassword}
                          onChange={setSkPassword}
                          placeholder="森空岛账号密码"
                          disabled={sklandPending !== null}
                        />
                      </>
                    ) : (
                      <>
                        <Input
                          label="Cred"
                          name="skland-cred"
                          type="text"
                          autoComplete="off"
                          value={skCred}
                          onChange={setSkCred}
                          placeholder="森空岛 cred（32 位）"
                          disabled={sklandPending !== null}
                        />
                        <Input
                          label="Token"
                          name="skland-token"
                          type="text"
                          autoComplete="off"
                          value={skToken}
                          onChange={setSkToken}
                          placeholder="森空岛登录 token"
                          disabled={sklandPending !== null}
                        />
                      </>
                    )}
                    <Input
                      label="角色 UID（可选）"
                      name="skland-uid"
                      type="text"
                      autoComplete="off"
                      value={skUid}
                      onChange={setSkUid}
                      placeholder="留空自动使用默认角色"
                      disabled={sklandPending !== null}
                    />

                    {displayError && (
                      <div className="status-danger rounded-[var(--app-radius-md)] px-3 py-2 text-xs leading-5" role="alert">
                        {displayError}
                      </div>
                    )}

                    <div className="space-y-2 pt-1">
                      <Button
                        type="submit"
                        variant="primary"
                        liquid
                        fullWidth
                        loading={sklandPending !== null}
                        loadingText="正在绑定并同步"
                        disabled={sklandPending !== null}
                        icon={<Users size={16} aria-hidden="true" />}
                      >
                        绑定并进入控制台
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        fullWidth
                        disabled={sklandPending !== null}
                        onClick={finishSetupWizard}
                        icon={<ArrowRight size={15} aria-hidden="true" />}
                      >
                        稍后在用户中心绑定，直接进入
                      </Button>
                    </div>
                  </form>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  )
}
