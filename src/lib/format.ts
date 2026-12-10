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

const istDateOnly = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

/** e.g. "9 Dec 2026", for dates the admin chooses, which have no meaningful time. */
export const formatISTDay = (iso: string): string => istDateOnly.format(new Date(iso))

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

/** The 'YYYY-MM-DD' day in India for an instant. */
export function istDay(iso: string | number): string {
  return new Date(new Date(iso).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)
}

/** The same time of day (in India, which has no daylight saving) on another day. */
export function moveToDay(iso: string, day: string): string {
  const days = (Date.parse(day) - Date.parse(istDay(iso))) / DAY_MS
  return new Date(Date.parse(iso) + days * DAY_MS).toISOString()
}

const INT_MAX = 2_147_483_647

/** "45.50" rupees to 4550 paise by reading the digits, with no float maths. Null if invalid. */
export function parseRupeesToPaise(text: string): number | null {
  const m = /^(\d*)(?:\.(\d{1,2}))?$/.exec(text.trim())
  if (!m || (m[1] === '' && m[2] === undefined) || (m[1] === '' && m[2] === '')) return null
  const paise = Number(m[1] || '0') * 100 + Number((m[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(paise) && paise <= INT_MAX ? paise : null
}

// Quantities are numeric(12, 3) in the database. Do the sums in thousandths so
// 0.1 + 0.2 stays 0.3.
const thousandths = (quantity: number) => Math.round(quantity * 1000)

export const addQuantity = (a: number, b: number): number => (thousandths(a) + thousandths(b)) / 1000

/** "1.25 kg"; plain counts ('numbers') show just the number. */
export function formatQuantity(quantity: number, unit: string): string {
  const n = String(thousandths(quantity) / 1000)
  return unit === 'numbers' ? n : `${n} ${unit}`
}

export const isStepOf = (quantity: number, step: number): boolean => thousandths(quantity) % thousandths(step) === 0

/** The largest multiple of step that fits in stock. */
export const wholeSteps = (stock: number, step: number): number =>
  (Math.floor(thousandths(stock) / thousandths(step)) * thousandths(step)) / 1000

/** Same rounding as Postgres round(quantity * price_paise). */
export const linePaise = (quantity: number, pricePaise: number): number =>
  Math.round((thousandths(quantity) * pricePaise) / 1000)

/** A non-negative number with up to 3 decimals from text, or null. */
export function parseQuantity(text: string): number | null {
  const t = text.trim()
  return /^(\d{1,9}(\.\d{1,3})?|\.\d{1,3})$/.test(t) ? Number(t) : null
}

export const parseStock = parseQuantity
