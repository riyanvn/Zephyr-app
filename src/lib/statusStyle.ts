import type { OrderStatus } from './grouping'

export const STATUS_STYLE: Record<OrderStatus, string> = {
  pending: 'bg-amber-100 text-amber-950 ring-1 ring-amber-200',
  fulfilled: 'bg-sage text-forest ring-1 ring-forest/15',
  cancelled: 'bg-oat text-ink-muted ring-1 ring-oat-border',
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: 'Pending',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
}
