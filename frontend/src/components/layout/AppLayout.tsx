import { ReactNode, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { useAuthStore } from '@/store/auth'
import { useToast } from '@/components/ui/use-toast'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Eye, EyeOff, Menu, RotateCcw, Search, WifiOff, Zap } from 'lucide-react'
import { useEffect } from 'react'
import { CommandPalette } from '@/components/CommandPalette'
import { ThemeToggle } from '@/components/ThemeToggle'
import { parseUtcTimestamp } from '@/lib/utils'
import { useTranslation } from 'react-i18next'
import { getLocaleString } from '@/i18n'

interface AppLayoutProps {
  children: ReactNode
}

export function AppLayout({ children }: AppLayoutProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [adminToken, setAdminToken] = useState('')
  const [verificationCode, setVerificationCode] = useState('')
  const [challengeId, setChallengeId] = useState<string | null>(null)
  const [challengeExpiresAt, setChallengeExpiresAt] = useState<string | null>(null)
  const [authError, setAuthError] = useState('')
  const [authStep, setAuthStep] = useState<'token' | 'verification'>('token')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false)
  const [showToken, setShowToken] = useState(false)
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => { const on = () => setOnline(true); const off = () => setOnline(false); window.addEventListener('online', on); window.addEventListener('offline', off); return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) } }, [])
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false)
  const {
    startLogin,
    verifyLogin,
    showAuthModal,
    closeAuthModal,
    isAuthenticated,
    isLoading: isAuthLoading,
  } = useAuthStore()
  const { addToast } = useToast()

  const resetAuthDialog = () => {
    setAdminToken('')
    setVerificationCode('')
    setChallengeId(null)
    setChallengeExpiresAt(null)
    setAuthError('')
    setAuthStep('token')
    setIsSubmitting(false)
  }

  const handleCloseAuthModal = () => {
    resetAuthDialog()
    closeAuthModal()
  }

  const finalizeLogin = () => {
    resetAuthDialog()
    setIsMobileNavOpen(false)
    addToast(t('auth.loginSuccess'), 'success')
    navigate('/dashboard', { replace: true })
  }

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setAuthError('')
    setIsSubmitting(true)

    try {
      if (authStep === 'token') {
        const loginResult = await startLogin(adminToken)

        if (loginResult.requiresVerification) {
          setAuthStep('verification')
          setChallengeId(loginResult.challengeId)
          setChallengeExpiresAt(loginResult.challengeExpiresAt)
          setVerificationCode('')
          addToast(t('auth.verificationSent'), 'success')
          return
        }

        finalizeLogin()
        return
      }

      if (!challengeId) {
        throw new Error(t('auth.sessionMissing'))
      }

      await verifyLogin(challengeId, verificationCode)
      finalizeLogin()
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : t('auth.loginFailed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleResendVerificationCode = async () => {
    if (!adminToken.trim()) {
      setAuthError(t('auth.reenterToken'))
      setAuthStep('token')
      return
    }

    setAuthError('')
    setIsSubmitting(true)

    try {
      const loginResult = await startLogin(adminToken)
      if (!loginResult.requiresVerification) {
        finalizeLogin()
        return
      }

      setAuthStep('verification')
      setChallengeId(loginResult.challengeId)
      setChallengeExpiresAt(loginResult.challengeExpiresAt)
      setVerificationCode('')
      addToast(t('auth.verificationResent'), 'success')
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : t('auth.loginFailed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const challengeExpiresText = (() => {
    const date = challengeExpiresAt ? parseUtcTimestamp(challengeExpiresAt) : null
    return date
      ? date.toLocaleString(getLocaleString(), { hour12: false })
      : ''
  })()

  return (
    <div className="flex">
      {isAuthenticated && !isAuthLoading && (
        <Sidebar
          className="hidden lg:flex sticky top-0 h-screen overflow-hidden"
          collapsed={isSidebarCollapsed}
          onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
          showCollapseToggle
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b bg-card/80 backdrop-blur-sm px-4 py-2.5 sticky top-0 z-30">
          <div className="flex items-center gap-2 lg:hidden">
            {isAuthenticated && !isAuthLoading && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-9 w-9"
                onClick={() => setIsMobileNavOpen(true)}
                aria-label={t('sidebar.openSidebar')}
              >
                <Menu className="h-4 w-4" />
              </Button>
            )}
            <div className="w-7 h-7 rounded-lg bg-primary flex items-center justify-center">
              <Zap className="h-3.5 w-3.5 text-white" />
            </div>
            <span className="font-semibold text-sm tracking-tight">One API on Workers</span>
          </div>
          <div className="hidden lg:block" />
          {!online && <span role="status" className="flex items-center gap-1.5 rounded-full bg-warning-tint px-2.5 py-1 text-xs font-medium text-warning"><WifiOff className="h-3.5 w-3.5" /> Offline — showing cached data</span>}
          <div className="flex items-center gap-2">
            {isAuthenticated && !isAuthLoading && (
              <button type="button" aria-label="Search (Ctrl+K)" className="hidden h-9 items-center gap-2 rounded-lg border px-3 text-sm text-muted-foreground hover:bg-surface-2 hover:text-foreground md:flex"
                onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))}>
                <Search className="h-4 w-4" /><span>Search</span><kbd className="rounded border bg-card px-1.5 py-0.5 font-mono text-[10px]">Ctrl K</kbd>
              </button>
            )}
            <ThemeToggle />
          </div>
        </header>

        <main className="flex-1 bg-background">
          <div className="mx-auto max-w-7xl w-full">
            {children}
          </div>
        </main>
      </div>

      {isAuthenticated && !isAuthLoading && isMobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => setIsMobileNavOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 shadow-2xl">
            <Sidebar
              onNavigate={() => setIsMobileNavOpen(false)}
              onClose={() => setIsMobileNavOpen(false)}
              collapsed={false}
              showCollapseToggle={false}
            />
          </div>
        </div>
      )}

      <CommandPalette enabled={isAuthenticated && !isAuthLoading} />

      {/* Auth Dialog */}
      <Dialog open={showAuthModal} onOpenChange={(open) => !open && handleCloseAuthModal()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('auth.title')}</DialogTitle>
            <DialogDescription>
              {authStep === 'token'
                ? t('auth.descToken')
                : t('auth.descVerification')}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleAuthSubmit}>
            <div className="space-y-4">
              {authStep === 'token' ? (
                <div className="space-y-2">
                  <Label className="block" htmlFor="adminToken">{t('auth.tokenLabel')}</Label>
                  <div className="relative">
                  <Input
                    id="adminToken"
                    type={showToken ? 'text' : 'password'}
                    className="pr-11 font-mono"
                    placeholder={t('auth.tokenPlaceholder')}
                    value={adminToken}
                    onChange={(e) => setAdminToken(e.target.value)}
                    required
                  />
                  <button type="button" aria-label={showToken ? 'Hide token' : 'Show token'} onClick={() => setShowToken((v) => !v)} className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground">
                    {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                  </div>
                  <p className="text-xs text-muted-foreground">Your session stays signed in on this device until you log out or it expires.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label className="block" htmlFor="verificationCode">{t('auth.verificationLabel')}</Label>
                  <Input
                    id="verificationCode"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder={t('auth.verificationPlaceholder')}
                    value={verificationCode}
                    onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    required
                  />
                  <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span>{challengeExpiresText ? t('auth.verificationExpiry', { time: challengeExpiresText }) : t('auth.verificationDefault')}</span>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-foreground hover:text-muted-foreground"
                      onClick={handleResendVerificationCode}
                      disabled={isSubmitting}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {t('auth.resend')}
                    </button>
                  </div>
                </div>
              )}

              {authError && (
                <Alert variant="destructive">
                  <AlertDescription>{authError}</AlertDescription>
                </Alert>
              )}
            </div>

            <DialogFooter className="mt-6 gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={authStep === 'verification'
                  ? () => {
                    setAuthStep('token')
                    setVerificationCode('')
                    setChallengeId(null)
                    setChallengeExpiresAt(null)
                    setAuthError('')
                  }
                  : handleCloseAuthModal}
                className='mr-0'
              >
                {authStep === 'verification' ? t('auth.backToPrevious') : t('common.cancel')}
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting
                  ? authStep === 'verification'
                    ? t('auth.verifying')
                    : t('auth.sending')
                  : authStep === 'verification'
                    ? t('auth.verifyAndLogin')
                    : t('auth.login')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
