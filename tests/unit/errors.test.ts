import { describe, expect, it } from 'vitest'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { friendlyError, friendlyErrorAsync } from '../../src/lib/errors'

const GENERIC = 'Something went wrong. Please try again.'
const SWITCHED_OFF = 'Your account has been switched off. Please contact us.'

describe('friendlyError', () => {
  it.each([
    ['insufficient_stock:12:3', 'Only 3 left of this item'],
    ['insufficient_stock:12:0', 'Only 0 left of this item'],
    ['insufficient_stock:12:0.5', 'Only 0.5 left of this item'],
    ['not_cancellable', 'This order can no longer be cancelled. Contact us to cancel this order.'],
    ['product_unavailable:7', 'This item is no longer available'],
    ['product_unavailable', 'This item is no longer available'],
    ['invalid_quantity', 'That quantity is not allowed for this item'],
    ['empty_order', 'Your order has no items'],
    ['order_too_large', 'This order is too large. Please place it in smaller parts.'],
    ['account_inactive', SWITCHED_OFF],
    ['not_in_group', 'You are not a member of that group'],
    ['not_admin', 'Only admins can do that'],
    ['refund_not_applicable', 'A refund does not apply to this order'],
    ['last_admin', 'There must be at least one active admin'],
    ['cannot_deactivate_self', 'You cannot switch off your own account'],
    ['phone_taken', 'An account with this number already exists'],
    ['invalid_phone', 'Enter a 10-digit mobile number'],
    ['password_too_short', 'Password must be at least 6 characters'],
    ['password_too_long', 'Password is too long. Use at most 72 characters.'],
    ['invalid_full_name', 'Please enter your name'],
    ['invalid_credentials', 'Wrong username, mobile number or password'],
    ['username_taken', 'That username is already taken'],
    ['invalid_username', 'Username: 2 to 30 letters, numbers, dots, dashes or underscores, with at least one letter'],
    ['invalid_login', 'Enter your username or 10-digit mobile number'],
    ['over_request_rate_limit', 'Too many attempts. Please wait a few minutes and try again.'],
    ['user_banned', SWITCHED_OFF],
  ])('maps %s', (code, text) => {
    expect(friendlyError(code)).toBe(text)
    expect(friendlyError(new Error(code))).toBe(text)
    expect(friendlyError({ message: code })).toBe(text)
  })

  it('reads PostgrestError message', () => {
    expect(friendlyError({ code: 'P0001', message: 'not_cancellable', details: null, hint: null })).toContain(
      'can no longer be cancelled',
    )
  })

  it('reads AuthError code before message', () => {
    expect(friendlyError({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe(
      'Wrong username, mobile number or password',
    )
    expect(friendlyError({ code: 'user_banned', message: 'User is banned' })).toBe(SWITCHED_OFF)
    expect(friendlyError({ message: 'Invalid login credentials' })).toBe('Wrong username, mobile number or password')
  })

  it('maps sign-up failures', () => {
    expect(friendlyError({ code: 'user_already_exists', message: 'User already registered' })).toBe(
      'An account with this number already exists',
    )
    expect(friendlyError({ code: 'weak_password', message: 'Password should be at least 6 characters' })).toBe(
      'Password must be at least 6 characters',
    )
  })

  it('reads the JSON body of a FunctionsHttpError', () => {
    const e = { name: 'FunctionsHttpError', message: 'Edge Function returned a non-2xx status code', context: { error: 'last_admin' } }
    expect(friendlyError(e)).toBe('There must be at least one active admin')
    const nested = { message: 'Edge Function returned a non-2xx status code', context: { body: { error: 'phone_taken' } } }
    expect(friendlyError(nested)).toBe('An account with this number already exists')
  })

  it('reads the Response of a FunctionsHttpError via parsed body', () => {
    const e = { message: 'x', context: { error: { message: 'not_admin' } } }
    expect(friendlyError(e)).toBe('Only admins can do that')
  })

  it.each([
    ['order_cancelled', 'This order is cancelled. Reopen it to change quantities.'],
    ['invalid_date', 'Choose a date'],
  ])('explains %s', (code, message) => {
    expect(friendlyError({ code: 'P0001', message: code })).toBe(message)
  })

  it('no longer knows the v1 apartment codes', () => {
    for (const code of ['invalid_apartment']) {
      expect(friendlyError(code)).toBe(GENERIC)
    }
  })

  it('handles plain strings, nulls and unknowns', () => {
    expect(friendlyError('something odd')).toBe(GENERIC)
    expect(friendlyError(new Error('boom'))).toBe(GENERIC)
    expect(friendlyError(null)).toBe(GENERIC)
    expect(friendlyError(undefined)).toBe(GENERIC)
    expect(friendlyError(42)).toBe(GENERIC)
    expect(friendlyError({})).toBe(GENERIC)
  })

  it('friendlyErrorAsync reads a real FunctionsHttpError response body', async () => {
    const wrap = (body: string, status = 400) =>
      new FunctionsHttpError(new Response(body, { status, headers: { 'Content-Type': 'application/json' } }))
    expect(await friendlyErrorAsync(wrap(JSON.stringify({ error: 'last_admin' })))).toBe(
      'There must be at least one active admin',
    )
    expect(await friendlyErrorAsync(wrap(JSON.stringify({ error: 'cannot_deactivate_self' })))).toBe(
      'You cannot switch off your own account',
    )
    expect(await friendlyErrorAsync(wrap('not json', 500))).toBe(GENERIC)
    expect(await friendlyErrorAsync(wrap(JSON.stringify({ error: 'mystery' })))).toBe(GENERIC)
  })

  it('friendlyErrorAsync passes other errors through', async () => {
    expect(await friendlyErrorAsync({ code: 'invalid_credentials', message: 'x' })).toBe('Wrong username, mobile number or password')
    expect(await friendlyErrorAsync(null)).toBe(GENERIC)
  })
})
