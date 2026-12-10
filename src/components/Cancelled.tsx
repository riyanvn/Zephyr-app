import type { ReactNode } from 'react'

export function ShowCancelledBox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-5" />
      Show cancelled orders
    </label>
  )
}

export function CancelledSection({ children }: { children: ReactNode }) {
  return (
    <section aria-label="Cancelled orders" className="mt-8">
      <h2 className="font-display mb-3 border-b border-oat-border pb-1 text-xl font-semibold text-ink-muted">
        Cancelled orders
      </h2>
      {children}
    </section>
  )
}
