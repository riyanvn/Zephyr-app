// One table of phone inputs for both normalisers: normalizePhone (TS, unit
// tests) and public.normalize_phone (SQL, db tests). Both must agree on every
// row. null means invalid.
export const PHONE_CASES: [input: string, expected: string | null][] = [
  ['98765 43210', '9876543210'],
  ['+91 98765-43210', '9876543210'],
  ['919876543210', '9876543210'],
  ['09876543210', '9876543210'],
  ['(+91) 98765 43210', '9876543210'],
  ['9876543210', '9876543210'],
  ['6000000000', '6000000000'],
  ['9198765432', '9198765432'],
  ['12345', null],
  ['5876543210', null],
  ['+1 9876543210', null],
  ['', null],
  ['98765432100', null],
  ['+91 0 9876543210', null],
  ['9876x43210', null],
  // Only ASCII whitespace is stripped, on both sides (no-break space here).
  ['98765\u00a043210', null],
]
