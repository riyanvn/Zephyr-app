import type { ReactNode } from 'react'
import { useAuth } from '../features/auth/useAuth'

export const APP_NAME = 'Zephyr'

/** Minimal botanical leaf + breeze emblem matching public/favicon.svg. */
export function BrandMark({ className = 'size-8' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 512 512"
      className={`shrink-0 rounded-xl ${className}`}
    >
      <rect width="512" height="512" rx="112" fill="#1B4332" />
      <path d="M162 322c4-112 72-180 184-188-8 106-66 172-162 178" fill="#FBF9F4" />
      <path d="M158 338c38-58 92-104 156-132" fill="none" stroke="#1B4332" strokeWidth="18" strokeLinecap="round" />
      <path d="M148 360c44 16 116 12 184-26" fill="none" stroke="#E9C46A" strokeWidth="20" strokeLinecap="round" />
    </svg>
  )
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="flex min-h-dvh items-center justify-center bg-linen text-ink-muted">
      {label}...
    </div>
  )
}

/** Shell for signed-in pages: Zephyr wordmark, signed-in name, log out. */
export function Layout({ children }: { children: ReactNode }) {
  const { profile, signOut } = useAuth()
  return (
    <div className="min-h-dvh bg-linen text-ink">
      <header className="sticky top-0 z-10 border-b border-oat-border bg-linen/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark className="size-8" />
            <div className="flex min-w-0 items-baseline gap-2.5">
              <span className="font-display shrink-0 whitespace-nowrap text-xl font-semibold tracking-tight text-forest">
                {APP_NAME}
              </span>
              <span className="hidden whitespace-nowrap text-xs font-medium tracking-wide text-ink-muted sm:inline">
                Farm-direct organic
              </span>
            </div>
          </div>
          <div className="flex min-w-0 items-center gap-2.5">
            {profile && (
              <span className="min-w-0 max-w-28 truncate rounded-full bg-oat px-3 py-1 text-xs font-medium text-ink sm:max-w-44">
                {profile.full_name}
              </span>
            )}
            <button
              type="button"
              onClick={() => void signOut()}
              className="min-h-11 shrink-0 whitespace-nowrap rounded-xl border border-oat-border bg-white px-3.5 text-sm font-medium text-ink active:bg-oat"
            >
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">{children}</main>
    </div>
  )
}

/** Editorial farm-to-table welcome shell for log in and sign up screens. */
export function AuthShell({
  title,
  subtitle = 'Use your mobile number to view your community harvest.',
  children,
}: {
  title: string
  subtitle?: string
  children: ReactNode
}) {
  return (
    <main className="min-h-dvh bg-forest text-linen md:grid md:grid-cols-12">
      <section className="flex flex-col justify-between px-6 pt-8 pb-6 md:col-span-5 md:px-10 md:py-12 lg:col-span-6 lg:px-14">
        <div className="mx-auto w-full max-w-md md:mx-0">
          <div className="flex items-center gap-3">
            <BrandMark className="size-10 ring-1 ring-[#D4E2D8]/25" />
            <div>
              <p className="font-display text-2xl font-semibold tracking-tight text-linen">{APP_NAME}</p>
              <p className="text-xs font-medium uppercase tracking-widest text-[#D4E2D8]">
                Direct from the farm
              </p>
            </div>
          </div>
          <p className="font-display mt-5 text-2xl leading-snug font-normal text-linen md:mt-10 md:text-3xl">
            Organic harvests, straight from partner growers to your neighbourhood group.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-[#D4E2D8]">
            No middlemen, warehouse delays, or guesswork—just seasonal produce priced per community drop and settled offline on delivery.
          </p>
        </div>

        <dl className="mt-8 hidden space-y-3 border-t border-[#D4E2D8]/20 pt-6 text-sm md:block">
          <div>
            <dt className="font-semibold text-linen">Farmer-direct sourcing</dt>
            <dd className="text-[#D4E2D8]">Every crate comes straight from partner organic farms.</dd>
          </div>
          <div>
            <dt className="font-semibold text-linen">Community group pricing</dt>
            <dd className="text-[#D4E2D8]">See harvests and shared stock tailored to your delivery group.</dd>
          </div>
          <div>
            <dt className="font-semibold text-linen">Simple offline payment</dt>
            <dd className="text-[#D4E2D8]">Reserve quantities online and settle payment offline on drop day.</dd>
          </div>
        </dl>
      </section>

      <section className="flex items-start justify-center bg-linen px-4 py-8 text-ink md:col-span-7 md:items-center md:px-10 lg:col-span-6">
        <div className="w-full max-w-sm rounded-2xl border border-oat-border bg-white p-6 shadow-sm sm:p-8">
          <h1 className="font-display mb-1.5 text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          <p className="mb-6 text-sm text-ink-muted">{subtitle}</p>
          {children}
        </div>
      </section>
    </main>
  )
}

export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink">{label}</span>
      <input
        {...input}
        className="min-h-12 w-full rounded-xl border border-oat-border bg-linen/50 px-3.5 text-base text-ink placeholder:text-ink-muted focus:border-forest focus:bg-white focus:outline-2 focus:outline-forest"
      />
      {hint && <span className="mt-1 block text-xs text-ink-muted">{hint}</span>}
    </label>
  )
}

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800">
      {message}
    </p>
  )
}

export function PrimaryButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className="min-h-12 w-full rounded-xl bg-forest px-4 text-base font-semibold text-white active:bg-forest-hover disabled:opacity-60"
    />
  )
}
