const rupees = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export function formatRupees(paise: number): string {
  return `₹${rupees.format(paise / 100)}`
}

const ist = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
})

/** e.g. "9 Dec 2026, 12:15 am" */
export function formatIST(iso: string): string {
  return ist
    .format(new Date(iso))
    .replace(/[\u202f\u00a0]/g, ' ')
    .replace(/\b(am|pm)\b/gi, (m) => m.toLowerCase())
}

const INT_MAX = 2_147_483_647

/** "45.50" rupees to 4550 paise by reading the digits, with no float maths. Null if invalid. */
export function parseRupeesToPaise(text: string): number | null {
  const m = /^(\d*)(?:\.(\d{1,2}))?$/.exec(text.trim())
  if (!m || (m[1] === '' && m[2] === undefined) || (m[1] === '' && m[2] === '')) return null
  const paise = Number(m[1] || '0') * 100 + Number((m[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(paise) && paise <= INT_MAX ? paise : null
}

/** Whole non-negative number from text, or null. */
export function parseStock(text: string): number | null {
  const t = text.trim()
  if (!/^\d+$/.test(t)) return null
  const n = Number(t)
  return n <= INT_MAX ? n : null
}
