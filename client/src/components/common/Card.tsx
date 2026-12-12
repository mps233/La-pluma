import type { HTMLAttributes, ReactNode, Ref } from 'react'
import CjkText from './CjkText'
import SmoothSurface from './SmoothSurface'

interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  children: ReactNode
  className?: string
  smoothCorners?: boolean
  smoothRadius?: number
  padding?: 'default' | 'none'
  ref?: Ref<HTMLDivElement>
}

interface CardHeaderProps {
  icon?: ReactNode
  title: string
  actions?: ReactNode
}

interface CardContentProps {
  children: ReactNode
  className?: string
}

function SmoothCardSurface({ children, radius }: { children: ReactNode; radius?: number }) {
  return (
    <SmoothSurface className="app-card-smooth-surface" radius={radius}>
      {children}
    </SmoothSurface>
  )
}

export function Card({
  children,
  className = '',
  smoothCorners = false,
  smoothRadius,
  padding = 'default',
  ref,
  ...rest
}: CardProps) {
  const flushClass = padding === 'none' ? ' app-card-flush' : ''
  const cardClassName = `app-card surface-panel${flushClass}${className ? ` ${className}` : ''}`
  const cardContent = smoothCorners
    ? <SmoothCardSurface radius={smoothRadius}>{children}</SmoothCardSurface>
    : children

  return (
    <div
      ref={ref}
      {...rest}
      className={cardClassName}
      data-smooth-corners={smoothCorners ? 'true' : undefined}
    >
      {cardContent}
    </div>
  )
}

export function CardHeader({ icon, title, actions }: CardHeaderProps) {
  return (
    <div className="app-card-header">
      <div className="flex items-center space-x-2">
        {icon}
        <h3 className="app-section-title text-primary"><CjkText>{title}</CjkText></h3>
      </div>
      {actions && <div>{actions}</div>}
    </div>
  )
}

export function CardContent({ children, className = '' }: CardContentProps) {
  return <div className={`app-card-content ${className}`}>{children}</div>
}
