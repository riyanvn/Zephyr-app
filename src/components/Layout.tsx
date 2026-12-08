import type { ReactNode } from 'react'
import { useAuth } from '../features/auth/useAuth'

export const APP_NAME = 'Community Orders'

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="flex min-h-dvh items-center justify-center text-stone-500">
      {label}...
    </div>
  )
}

/** Shell for signed-in pages: app name, who is logged in, log out. Reused by later tasks. */
export function Layout({ children }: { children: ReactNode }) {
  const { profile, signOut } = useAuth()
  return (
    <div className="min-h-dvh bg-stone-50 text-stone-900">
      <header className="sticky top-0 z-10 border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <span className="shrink-0 whitespace-nowrap text-lg font-bold tracking-tight text-emerald-800">{APP_NAME}</span>
          <div className="flex min-w-0 items-center gap-3">
            {profile && <span className="min-w-0 max-w-32 truncate text-sm text-stone-600">{profile.full_name}</span>}
            <button
              type="button"
              onClick={() => void signOut()}
              className="min-h-11 shrink-0 whitespace-nowrap rounded-lg border border-stone-300 px-4 text-sm font-medium text-stone-800 active:bg-stone-100"
            >
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-6">{children}</main>
    </div>
  )
}

/** Centered card for the log in and sign up screens. */
export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col justify-center bg-emerald-900 px-4 py-8">
      <div className="mx-auto w-full max-w-sm">
        <p className="mb-4 text-center text-sm font-semibold uppercase tracking-widest text-emerald-200">
          {APP_NAME}
        </p>
        <div className="rounded-2xl bg-white p-6 shadow-xl">
          <h1 className="mb-5 text-2xl font-bold text-stone-900">{title}</h1>
          {children}
        </div>
      </div>
    </div>
  )
}

export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-stone-700">{label}</span>
      <input
        {...input}
        className="min-h-12 w-full rounded-lg border border-stone-300 bg-white px-3 text-base text-stone-900 focus:border-emerald-700 focus:outline-2 focus:outline-emerald-700"
      />
      {hint && <span className="mt-1 block text-xs text-stone-500">{hint}</span>}
    </label>
  )
}

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
      {message}
    </p>
  )
}

export function PrimaryButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className="min-h-12 w-full rounded-lg bg-emerald-800 px-4 text-base font-semibold text-white active:bg-emerald-900 disabled:opacity-60"
    />
  )
}
