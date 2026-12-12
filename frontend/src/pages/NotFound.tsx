import { Button } from '@/components/ui/button'
import { Link } from 'react-router-dom'
import { ArrowLeft, RotateCcw, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export function NotFound() {
  const { t } = useTranslation()
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center animate-in">
      <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-xl bg-primary"><Zap className="h-7 w-7 text-white" /></div>
      <p className="text-sm font-semibold text-primary">404</p>
      <h1 className="mt-1 text-2xl font-semibold leading-8">{t('notFound.title')}</h1>
      <p className="mt-2 max-w-sm text-sm text-muted-foreground">This page does not exist in the One API console.</p>
      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row">
        <Button variant="outline" onClick={() => window.location.reload()}><RotateCcw className="h-4 w-4" /> Reload</Button>
        <Button asChild><Link to="/"><ArrowLeft className="h-4 w-4" /> {t('notFound.backHome')}</Link></Button>
      </div>
    </div>
  )
}
