import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { addQuantity } from '../../lib/format'
import { useAuth } from '../auth/useAuth'
import { CartContext, type Cart, type CartLine } from './useCart'

const STORAGE_KEY = 'cart-v2'
const LAST_GROUP_KEY = 'last-group-v2'

function isLine(v: unknown): v is CartLine {
  if (typeof v !== 'object' || v === null) return false
  const l = v as Record<string, unknown>
  return Number.isInteger(l.productId) && Number.isFinite(l.quantity) && (l.quantity as number) > 0
}

function readLastGroup(userId: string): number | null {
  try {
    const raw = localStorage.getItem(LAST_GROUP_KEY)
    if (!raw) return null
    const map: unknown = JSON.parse(raw)
    if (typeof map !== 'object' || map === null) return null
    const g = (map as Record<string, unknown>)[userId]
    return Number.isInteger(g) ? (g as number) : null
  } catch {
    return null
  }
}

function writeLastGroup(userId: string, groupId: number | null) {
  if (groupId === null) return
  try {
    const raw = localStorage.getItem(LAST_GROUP_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    const map = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
    localStorage.setItem(LAST_GROUP_KEY, JSON.stringify({ ...map, [userId]: groupId }))
  } catch {
    // Private mode or full disk.
  }
}

/** Reads the saved cart, ignoring anything that belongs to another user or is malformed. */
function read(userId: string | null): { groupId: number | null; lines: CartLine[] } {
  if (!userId) return { groupId: null, lines: [] }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const saved: unknown = JSON.parse(raw)
      if (typeof saved === 'object' && saved !== null) {
        const s = saved as { userId?: unknown; groupId?: unknown; lines?: unknown }
        if (s.userId === userId) {
          const groupId = Number.isInteger(s.groupId) ? (s.groupId as number) : readLastGroup(userId)
          const lines = groupId !== null && Array.isArray(s.lines) ? s.lines.filter(isLine) : []
          return { groupId, lines }
        }
      }
    }
  } catch {
    // Fall through to remembered group.
  }
  return { groupId: readLastGroup(userId), lines: [] }
}

function write(userId: string, groupId: number | null, lines: CartLine[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, groupId, lines }))
    writeLastGroup(userId, groupId)
  } catch {
    // Private mode or a full disk: the cart still works in memory.
  }
}

function toQuantity(q: number): number {
  return Number.isFinite(q) ? addQuantity(q, 0) : 0
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const userId = session?.user.id ?? null
  const [state, setState] = useState(() => ({ userId, ...read(userId) }))

  // A different user on the same device starts from their own saved cart.
  if (state.userId !== userId) setState({ userId, ...read(userId) })

  useEffect(() => {
    if (state.userId !== null && state.userId === userId) {
      write(state.userId, state.groupId, state.lines)
    }
  }, [state, userId])

  const value = useMemo<Cart>(() => {
    const activeGroupId = state.userId === userId ? state.groupId : null
    const activeLines = state.userId === userId ? state.lines : []
    const updateLines = (fn: (lines: CartLine[]) => CartLine[]) =>
      setState((s) => ({ ...s, lines: fn(s.lines) }))
    return {
      groupId: activeGroupId,
      lines: activeLines,
      selectGroup: (groupId) =>
        setState((s) => (s.groupId === groupId ? s : { ...s, groupId, lines: [] })),
      add: (productId, quantity = 1) => {
        const q = toQuantity(quantity)
        if (q <= 0) return
        updateLines((lines) =>
          lines.some((l) => l.productId === productId)
            ? lines.map((l) => (l.productId === productId ? { ...l, quantity: addQuantity(l.quantity, q) } : l))
            : [...lines, { productId, quantity: q }],
        )
      },
      setQuantity: (productId, quantity) => {
        const q = toQuantity(quantity)
        updateLines((lines) =>
          q <= 0
            ? lines.filter((l) => l.productId !== productId)
            : lines.map((l) => (l.productId === productId ? { ...l, quantity: q } : l)),
        )
      },
      remove: (productId) => updateLines((lines) => lines.filter((l) => l.productId !== productId)),
      clear: () => updateLines(() => []),
    }
  }, [state, userId])

  return <CartContext value={value}>{children}</CartContext>
}
