import { supabase } from './supabase'

const PHONE_RE = /^[6-9][0-9]{9}$/

/**
 * Indian mobile number as 10 digits, or null. Same rule as public.normalize_phone:
 * strip spaces, dashes and brackets, then one leading +91, 91 (only when 12 digits
 * remain) or 0 (only when 11 remain).
 */
export function normalizePhone(raw: string): string | null {
  // ASCII whitespace only, as [[:space:]] in Postgres: \s would also take Unicode spaces.
  let s = raw.replace(/[ \t\n\r\v\f()-]+/g, '')
  if (s.startsWith('+91')) s = s.slice(3)
  else if (/^91[0-9]{10}$/.test(s)) s = s.slice(2)
  else if (/^0[0-9]{10}$/.test(s)) s = s.slice(1)
  return PHONE_RE.test(s) ? s : null
}

export function isValidPhone(raw: string): boolean {
  return normalizePhone(raw) !== null
}

/** Internal sign-in email. Never shown to users. Throws invalid_phone for an invalid phone. */
export function phoneToEmail(phone: string): string {
  const p = normalizePhone(phone)
  if (!p) throw new Error('invalid_phone')
  return `${p}@residents.invalid`
}

export type Role = 'resident' | 'admin'

export type Profile = {
  id: string
  full_name: string
  phone: string
  address: string | null
  role: Role
  active: boolean
}

export type SignUpInput = {
  fullName: string
  phone: string
  password: string
  address?: string
}

export const MIN_PASSWORD_LENGTH = 6

/** bcrypt ignores everything past 72 bytes, so GoTrue and the admin function refuse longer passwords. */
const MAX_PASSWORD_BYTES = 72

export function isPasswordTooLong(password: string): boolean {
  return new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES
}

/** Throws a Postgrest/Auth error; map it with friendlyError(). */
export async function signIn(phone: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({
    email: phoneToEmail(phone),
    password,
  })
  if (error) throw error
}

/**
 * Real GoTrue hides trigger failures behind a generic "Database error saving new user",
 * so every rule the trigger enforces is checked here first, with a readable message.
 */
export async function signUp(input: SignUpInput): Promise<void> {
  const phone = normalizePhone(input.phone)
  const fullName = input.fullName.trim()
  const address = input.address?.trim() || undefined
  if (!phone) throw new Error('invalid_phone')
  if (input.password.length < MIN_PASSWORD_LENGTH) throw new Error('password_too_short')
  if (isPasswordTooLong(input.password)) throw new Error('password_too_long')
  if (!fullName) throw new Error('invalid_full_name')

  const { data: available, error: checkError } = await supabase.rpc('phone_available', {
    p_phone: phone,
  })
  if (checkError) throw checkError
  if (!available) throw new Error('phone_taken')

  const { error } = await supabase.auth.signUp({
    email: phoneToEmail(phone),
    password: input.password,
    options: { data: { full_name: fullName, phone, address } },
  })
  if (error) throw error
}

export function homeFor(role: Role): string {
  return role === 'admin' ? '/admin/orders' : '/'
}
