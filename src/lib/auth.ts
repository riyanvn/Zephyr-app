import { normalizeApartment } from './apartments'
import { supabase } from './supabase'

const USERNAME_RE = /^[a-z0-9_]{3,20}$/

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase()
}

export function isValidUsername(u: string): boolean {
  return USERNAME_RE.test(u)
}

/** Internal sign-in email. Never shown to users. */
export function usernameToEmail(u: string): string {
  return `${normalizeUsername(u)}@residents.invalid`
}

export type Role = 'resident' | 'admin'

export type Profile = {
  id: string
  username: string
  full_name: string
  apartment: string
  role: Role
  active: boolean
}

export type SignUpInput = {
  username: string
  password: string
  fullName: string
  apartment: string
}

export const MIN_PASSWORD_LENGTH = 6

/** bcrypt ignores everything past 72 bytes, so GoTrue and the admin function refuse longer passwords. */
const MAX_PASSWORD_BYTES = 72

export function isPasswordTooLong(password: string): boolean {
  return new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES
}

/** Throws a Postgrest/Auth error; map it with friendlyError(). */
export async function signIn(username: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({
    email: usernameToEmail(username),
    password,
  })
  if (error) throw error
}

/**
 * Real GoTrue hides trigger failures behind a generic "Database error saving new user",
 * so every rule the trigger enforces is checked here first, with a readable message.
 */
export async function signUp(input: SignUpInput): Promise<void> {
  const username = normalizeUsername(input.username)
  const fullName = input.fullName.trim()
  const apartment = input.apartment.trim()
  if (!isValidUsername(username)) throw new Error('invalid_username')
  if (input.password.length < MIN_PASSWORD_LENGTH) throw new Error('password_too_short')
  if (!fullName) throw new Error('invalid_full_name')
  if (!normalizeApartment(apartment)) throw new Error('invalid_apartment')

  const { data: available, error: checkError } = await supabase.rpc('username_available', {
    p_username: username,
  })
  if (checkError) throw checkError
  if (!available) throw new Error('username_taken')

  const { error } = await supabase.auth.signUp({
    email: usernameToEmail(username),
    password: input.password,
    options: { data: { username, full_name: fullName, apartment } },
  })
  if (error) throw error
}

export function homeFor(role: Role): string {
  return role === 'admin' ? '/admin/orders' : '/'
}
