import type { ReactNode } from 'react'
import { useAuth } from '../features/auth/useAuth'

export const APP_NAME = 'Zypher'

/** The Zypher bird, from public/logo.png (scripts/make-icons.mjs). */
export function BrandMark({ className = 'size-8' }: { className?: string }) {
  return <img src="/logo.png" alt="" width={32} height={32} className={`shrink-0 rounded-xl bg-white ${className}`} />
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="flex min-h-dvh items-center justify-center bg-linen text-ink-muted">
      {label}...
    </div>
  )
}

/** Shell for signed-in pages: Zypher wordmark, signed-in name, log out. */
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

/** White welcome shell for log in and sign up, so the bird sits on the page with no edge. */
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
    <main className="min-h-dvh bg-white text-ink md:grid md:grid-cols-2">
      <section className="flex flex-col items-center justify-center px-6 pt-8 md:py-12">
        <img src="/logo-large.webp" alt="" className="size-44 md:size-80 lg:size-96" />
        <p className="font-display mt-2 text-center text-4xl font-semibold tracking-tight text-forest md:text-5xl">
          {APP_NAME}
        </p>
        <p className="font-display mt-1 text-center text-xl text-forest md:text-2xl">We grow good food</p>
      </section>

      <section className="flex items-start justify-center px-4 py-8 md:items-center md:px-10">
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
