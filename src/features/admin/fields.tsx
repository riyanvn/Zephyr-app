import type { ReactNode } from 'react'

export const inputClass =
  'min-h-11 w-full rounded-xl border border-oat-border bg-white px-3 text-base text-ink focus:border-forest'

export const buttonClass =
  'min-h-11 shrink-0 whitespace-nowrap rounded-xl border border-oat-border bg-white px-4 text-sm font-semibold text-ink active:bg-oat disabled:opacity-60'

export const primaryClass =
  'min-h-11 shrink-0 whitespace-nowrap rounded-xl bg-forest px-4 text-sm font-semibold text-white active:bg-forest-hover disabled:opacity-60'

/** Label text is only `label`, so the accessible name stays short; `hint` sits outside the label. */
export function FieldBox({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink">{label}</span>
        {children}
      </label>
      {hint && <p className="mt-1 text-xs text-ink-muted">{hint}</p>}
    </div>
  )
}
