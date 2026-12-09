import { describe, expect, it } from 'vitest'
import {
  isPasswordTooLong,
  isValidPhone,
  normalizePhone,
  normalizeUsername,
  phoneToEmail,
  signIn,
  signUp,
} from '../../src/lib/auth'
import { formatIST, formatRupees, istDay, moveToDay } from '../../src/lib/format'
import { PHONE_CASES } from '../phone-cases'

describe('isPasswordTooLong (bcrypt and GoTrue stop at 72 bytes)', () => {
  it('counts UTF-8 bytes, not characters', () => {
    expect(isPasswordTooLong('a'.repeat(72))).toBe(false)
    expect(isPasswordTooLong('a'.repeat(73))).toBe(true)
    expect(isPasswordTooLong('é'.repeat(36))).toBe(false)
    expect(isPasswordTooLong('é'.repeat(37))).toBe(true)
  })
})

describe('phone helpers (same table as public.normalize_phone in tests/db/profiles.test.ts)', () => {
  it.each(PHONE_CASES)('normalizePhone(%j) is %j', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected)
    expect(isValidPhone(input)).toBe(expected !== null)
  })
  it('builds the internal email from the normalised phone', () => {
    expect(phoneToEmail('+91 98765-43210')).toBe('9876543210@residents.invalid')
    expect(phoneToEmail('9876543210')).toBe('9876543210@residents.invalid')
  })
  it('refuses to build an email from an invalid phone', () => {
    expect(() => phoneToEmail('12345')).toThrow('invalid_phone')
  })
})

describe('signUp checks before any network call', () => {
  const ok = { fullName: 'Zara K', username: 'zara.k', phone: '98765 43210', password: 'pass-123' }
  it.each([
    [{ ...ok, phone: '12345' }, 'invalid_phone'],
    [{ ...ok, password: 'abc' }, 'password_too_short'],
    [{ ...ok, password: 'x'.repeat(73) }, 'password_too_long'],
    [{ ...ok, fullName: '   ' }, 'invalid_full_name'],
    [{ ...ok, username: '9876543210' }, 'invalid_username'],
  ])('%j fails with %s', async (input, code) => {
    await expect(signUp(input)).rejects.toThrow(code)
  })
})

describe('signIn', () => {
  it('refuses something that is neither a username nor a phone, before any network call', async () => {
    for (const bad of ['', '5876543210', 'has space']) {
      await expect(signIn(bad, 'pass-123'), bad).rejects.toThrow('invalid_login')
    }
  })
})

describe('formatRupees', () => {
  it('formats paise as rupees', () => {
    expect(formatRupees(123450)).toBe('₹1,234.50')
    expect(formatRupees(0)).toBe('₹0.00')
    expect(formatRupees(5)).toBe('₹0.05')
  })
})

describe('formatIST', () => {
  it('shows Asia/Kolkata time', () => {
    const s = formatIST('2026-12-08T18:45:00Z')
    expect(s).toContain('9 Dec 2026')
    expect(s).toContain('12:15 am')
  })
})

describe('IST days', () => {
  it('names the day in India, not in UTC', () => {
    expect(istDay('2026-12-08T18:45:00Z')).toBe('2026-12-09')
  })
  it('moves an instant to another day and keeps the time of day in India', () => {
    expect(moveToDay('2026-12-08T18:45:00Z', '2026-01-15')).toBe('2026-01-14T18:45:00.000Z')
  })
})

describe('normalizeUsername', () => {
  it('lowercases and trims a valid username', () => {
    expect(normalizeUsername('  Zara.K-7_ ')).toBe('zara.k-7_')
    expect(normalizeUsername('no')).toBe('no')
  })
  it('refuses anything that could be mistaken for a phone, or is badly formed', () => {
    for (const bad of ['', 'a', 'has space', '_zara', 'zara@x', '9876543210', '98765-43210', 'x'.repeat(31)]) {
      expect(normalizeUsername(bad), bad).toBeNull()
    }
  })
})
