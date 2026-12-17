import type { ReactNode } from 'react'
import { AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react'

type AlertVariant = 'info' | 'success' | 'warning' | 'error'

interface StatusAlertProps {
  variant: AlertVariant
  title?: string
  children: ReactNode
}

const VARIANT_STYLES: Record<
  AlertVariant,
  { container: string; iconColor: string; Icon: typeof Info }
> = {
  info: {
    container: 'border-[#E8E8E8] bg-[#FAFAF8] text-[#202124]',
    iconColor: 'text-[#6B7280]',
    Icon: Info,
  },
  success: {
    container: 'border-emerald-200 bg-emerald-50/70 text-emerald-950',
    iconColor: 'text-emerald-700',
    Icon: CheckCircle2,
  },
  warning: {
    container: 'border-amber-200 bg-amber-50/80 text-amber-950',
    iconColor: 'text-amber-700',
    Icon: AlertTriangle,
  },
  error: {
    container: 'border-[#E3B4B8] bg-[#F8E9EA] text-[#842632]',
    iconColor: 'text-[#B52F3B]',
    Icon: AlertCircle,
  },
}

export function StatusAlert({ variant, title, children }: StatusAlertProps) {
  const { container, iconColor, Icon } = VARIANT_STYLES[variant]
  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-3 rounded-xl border px-4 py-3.5 text-sm ${container}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <p className="font-semibold">{title}</p>}
        <div className="leading-relaxed opacity-95">{children}</div>
      </div>
    </div>
  )
}
