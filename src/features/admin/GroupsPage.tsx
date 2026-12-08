import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ErrorNote } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import {
  createGroup,
  fetchGroupMembers,
  fetchGroupProducts,
  fetchGroups,
  shownError,
  type AdminGroup,
  type GroupMemberRow,
  type GroupProductRow,
} from './adminApi'
import { FieldBox, inputClass, primaryClass } from './fields'

export default function GroupsPage() {
  const [groups, setGroups] = useState<AdminGroup[] | null>(null)
  const [members, setMembers] = useState<GroupMemberRow[]>([])
  const [listings, setListings] = useState<GroupProductRow[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [g, m, p] = await Promise.all([fetchGroups(), fetchGroupMembers(), fetchGroupProducts()])
      setGroups(g)
      setMembers(m)
      setListings(p)
      setError(null)
    } catch (e) {
      setError(friendlyError(e))
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchGroups(), fetchGroupMembers(), fetchGroupProducts()]).then(
      ([g, m, p]) => {
        if (cancelled) return
        setGroups(g)
        setMembers(m)
        setListings(p)
        setError(null)
      },
      (e: unknown) => {
        if (!cancelled) setError(friendlyError(e))
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  async function onCreate(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await createGroup(name)
      setName('')
      await load()
    } catch (err) {
      setError(shownError(err))
    }
    setBusy(false)
  }

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">Groups</h1>

      <form onSubmit={(e) => void onCreate(e)} className="flex flex-wrap items-end gap-2 rounded-2xl border border-oat-border bg-white p-3.5 shadow-xs">
        <div className="min-w-44 flex-1">
          <FieldBox label="New group name">
            <input
              value={name}
              onChange={(e) => {
                setError(null)
                setName(e.target.value)
              }}
              className={inputClass}
            />
          </FieldBox>
        </div>
        <button type="submit" disabled={busy} className={primaryClass}>
          {busy ? 'Creating...' : 'Create group'}
        </button>
      </form>

      <ErrorNote message={error} />
      {!groups && !error && <p className="text-stone-600">Loading...</p>}
      {groups?.length === 0 && <p className="text-stone-600">No groups yet.</p>}

      <ul className="space-y-2">
        {groups?.map((g) => {
          const memberCount = members.filter((m) => m.group_id === g.id).length
          const productCount = listings.filter((l) => l.group_id === g.id).length
          return (
            <li key={g.id} data-testid="admin-group">
              <Link
                to={`/admin/groups/${g.id}`}
                className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-oat-border bg-white p-3.5 shadow-xs active:bg-oat"
              >
                <span className="font-semibold text-forest">{g.name}</span>
                <span className="text-sm text-ink-muted">
                  {memberCount} {memberCount === 1 ? 'member' : 'members'} · {productCount}{' '}
                  {productCount === 1 ? 'product' : 'products'}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
