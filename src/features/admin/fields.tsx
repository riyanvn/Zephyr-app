import type { ReactNode } from 'react'

export const inputClass =
  'min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 text-base text-stone-900'

export const buttonClass =
  'min-h-11 shrink-0 whitespace-nowrap rounded-lg border border-stone-300 bg-white px-4 text-sm font-semibold text-stone-800 active:bg-stone-100 disabled:opacity-60'

export const primaryClass =
  'min-h-11 shrink-0 whitespace-nowrap rounded-lg bg-emerald-800 px-4 text-sm font-semibold text-white active:bg-emerald-900 disabled:opacity-60'

/** Label text is only `label`, so the accessible name stays short; `hint` sits outside the label. */
export function FieldBox({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-stone-700">{label}</span>
        {children}
      </label>
      {hint && <p className="mt-1 text-xs text-stone-600">{hint}</p>}
    </div>
  )
}
