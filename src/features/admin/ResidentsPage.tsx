import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ErrorNote } from '../../components/Layout'
import { compareApartments } from '../../lib/apartments'
import type { Profile } from '../../lib/auth'
import { friendlyError } from '../../lib/errors'
import { fetchResidents } from './adminApi'
import { inputClass } from './fields'

export function StatusBadges({ p }: { p: Pick<Profile, 'active' | 'role'> }) {
  return (
    <div className="flex shrink-0 flex-wrap justify-end gap-1">
      {p.role === 'admin' && (
        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">Admin</span>
      )}
      <span
        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${p.active ? 'bg-stone-100 text-stone-700' : 'bg-red-100 text-red-800'}`}
      >
        {p.active ? 'Active' : 'Switched off'}
      </span>
    </div>
  )
}

export default function ResidentsPage() {
  const [residents, setResidents] = useState<Profile[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  useEffect(() => {
    fetchResidents().then(setResidents, (e: unknown) => setError(friendlyError(e)))
  }, [])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (residents ?? [])
      .filter((r) => !q || r.full_name.toLowerCase().includes(q) || r.username.includes(q) || r.apartment.toLowerCase().includes(q))
      .sort((a, b) => compareApartments(a.apartment, b.apartment) || a.full_name.localeCompare(b.full_name))
  }, [residents, search])

  return (
    <>
      <h1 className="mb-3 text-xl font-bold">Residents</h1>
      <input
        type="search"
        aria-label="Search residents"
        placeholder="Search name, username or apartment"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className={`${inputClass} mb-3`}
      />
      <ErrorNote message={error} />
      {!residents && !error && <p className="text-stone-500">Loading...</p>}
      {residents && shown.length === 0 && <p className="text-stone-600">No residents match.</p>}
      <ul className="space-y-2">
        {shown.map((r) => (
          <li key={r.id}>
            <Link
              to={`/admin/residents/${r.id}`}
              data-testid="admin-resident"
              className="flex min-h-14 items-center justify-between gap-3 rounded-xl bg-white p-3 shadow-sm ring-1 ring-stone-200 active:bg-stone-100"
            >
              <div className="min-w-0">
                <p className="break-words font-semibold">{r.full_name}</p>
                <p className="break-all text-sm text-stone-600">
                  {r.apartment} · @{r.username}
                </p>
              </div>
              <StatusBadges p={r} />
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
