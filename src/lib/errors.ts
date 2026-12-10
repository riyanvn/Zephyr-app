const GENERIC = 'Something went wrong. Please try again.'
const SWITCHED_OFF = 'Your account has been switched off. Please contact us.'

const MESSAGES: Record<string, string> = {
  not_cancellable: 'This order can no longer be cancelled. Contact us to cancel this order.',
  invalid_quantity: 'That quantity is not allowed for this item',
  empty_order: 'Your order has no items',
  order_too_large: 'This order is too large. Please place it in smaller parts.',
  account_inactive: SWITCHED_OFF,
  user_banned: SWITCHED_OFF,
  not_in_group: 'You are not a member of that group',
  not_admin: 'Only admins can do that',
  refund_not_applicable: 'A refund does not apply to this order',
  last_admin: 'There must be at least one active admin',
  cannot_deactivate_self: 'You cannot switch off your own account',
  phone_taken: 'An account with this number already exists',
  user_already_exists: 'An account with this number already exists',
  invalid_phone: 'Enter a 10-digit mobile number',
  password_too_short: 'Password must be at least 6 characters',
  password_too_long: 'Password is too long. Use at most 72 characters.',
  weak_password: 'Password must be at least 6 characters',
  invalid_full_name: 'Please enter your name',
  invalid_credentials: 'Wrong username, mobile number or password',
  invalid_login: 'Enter your username or 10-digit mobile number',
  username_taken: 'That username is already taken',
  invalid_username: 'Username: 2 to 30 letters, numbers, dots, dashes or underscores, with at least one letter',
  over_request_rate_limit: 'Too many attempts. Please wait a few minutes and try again.',
  order_not_found: 'We could not find that order',
  order_cancelled: 'This order is cancelled. Reopen it to change quantities.',
  invalid_date: 'Choose a date',
  date_not_applicable: 'That has not happened to this order yet',
}

function fromToken(token: string): string | null {
  const stock = /^insufficient_stock:[^:]*:(\d+(?:\.\d+)?)$/.exec(token)
  if (stock) return `Only ${stock[1]} left of this item`
  if (token === 'product_unavailable' || token.startsWith('product_unavailable:')) {
    return 'This item is no longer available'
  }
  if (token === 'Invalid login credentials') return MESSAGES.invalid_credentials
  if (token === 'User already registered') return MESSAGES.user_already_exists
  return MESSAGES[token] ?? null
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

/** Candidate strings in an error, most specific first. */
function candidates(e: unknown, depth = 0): string[] {
  if (typeof e === 'string') return [e]
  if (!isRecord(e) || depth > 3) return []
  const out: string[] = []
  // AuthError exposes a stable `code`; PostgrestError's code is a SQLSTATE, which never matches.
  if (typeof e.code === 'string') out.push(e.code)
  if (typeof e.message === 'string') out.push(e.message)
  // FunctionsHttpError: the parsed JSON body `{ error }` (or `{ body: ... }`) lives in `context`.
  if (isRecord(e.context)) out.push(...candidates(e.context, depth + 1))
  if ('error' in e) out.push(...candidates(e.error, depth + 1))
  if ('body' in e) out.push(...candidates(e.body, depth + 1))
  return out
}

export function friendlyError(e: unknown): string {
  for (const c of candidates(e)) {
    const hit = fromToken(c.trim())
    if (hit) return hit
  }
  return GENERIC
}

/**
 * Like friendlyError, but first reads the body of an Edge Function failure. supabase-js puts the
 * response in `error.context` as an unread `Response`, so use this for `functions.invoke` errors.
 */
export async function friendlyErrorAsync(e: unknown): Promise<string> {
  if (isRecord(e) && typeof Response !== 'undefined' && e.context instanceof Response) {
    try {
      const body: unknown = await e.context.clone().json()
      return friendlyError({ message: e.message, context: body })
    } catch {
      return friendlyError(e)
    }
  }
  return friendlyError(e)
}
