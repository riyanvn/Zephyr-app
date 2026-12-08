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
