/** Same rule as public.normalize_apartment: uppercase, no spaces or hyphens ("2-b" is "2B"). */
export function normalizeApartment(raw: string): string {
  return raw.replace(/[\s-]+/g, '').toUpperCase()
}

const collator = new Intl.Collator('en', { numeric: true })

export function compareApartments(a: string, b: string): number {
  return collator.compare(a, b)
}
