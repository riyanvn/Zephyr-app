import { describe, expect, it } from 'vitest'
import { isPasswordTooLong, isValidUsername, normalizeUsername, usernameToEmail } from '../../src/lib/auth'
import { formatIST, formatRupees } from '../../src/lib/format'
import { compareApartments, normalizeApartment } from '../../src/lib/apartments'

describe('normalizeApartment (same rule as public.normalize_apartment)', () => {
  it('uppercases and strips spaces and hyphens', () => {
    expect(normalizeApartment(' 2-b ')).toBe('2B')
    expect(normalizeApartment('7 c')).toBe('7C')
    expect(normalizeApartment('a\t- 1')).toBe('A1')
  })
  it('leaves nothing of an apartment made only of spaces and hyphens', () => {
    expect(normalizeApartment('-')).toBe('')
    expect(normalizeApartment(' - - ')).toBe('')
  })
})

describe('isPasswordTooLong (bcrypt and GoTrue stop at 72 bytes)', () => {
  it('counts UTF-8 bytes, not characters', () => {
    expect(isPasswordTooLong('a'.repeat(72))).toBe(false)
    expect(isPasswordTooLong('a'.repeat(73))).toBe(true)
    expect(isPasswordTooLong('é'.repeat(36))).toBe(false)
    expect(isPasswordTooLong('é'.repeat(37))).toBe(true)
  })
})

describe('username helpers', () => {
  it('normalizes by trimming and lowercasing', () => {
    expect(normalizeUsername('  Meera_4B ')).toBe('meera_4b')
  })
  it('validates against ^[a-z0-9_]{3,20}$', () => {
    expect(isValidUsername('ab')).toBe(false)
    expect(isValidUsername('meera_4b')).toBe(true)
    expect(isValidUsername('meera 4b')).toBe(false)
    expect(isValidUsername('a'.repeat(20))).toBe(true)
    expect(isValidUsername('a'.repeat(21))).toBe(false)
  })
  it('builds the internal email from the normalized username', () => {
    expect(usernameToEmail('Meera')).toBe('meera@residents.invalid')
    expect(usernameToEmail(' Meera ')).toBe('meera@residents.invalid')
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

describe('compareApartments', () => {
  it('sorts numerically aware', () => {
    expect(['10A', '2A', '2B', 'A101', '1'].sort(compareApartments)).toEqual([
      '1',
      '2A',
      '2B',
      '10A',
      'A101',
    ])
  })
})
