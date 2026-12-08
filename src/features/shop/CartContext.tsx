import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useAuth } from '../auth/useAuth'
import { CartContext, type Cart, type CartLine } from './useCart'

const STORAGE_KEY = 'cart-v1'

function isLine(v: unknown): v is CartLine {
  if (typeof v !== 'object' || v === null) return false
  const l = v as Record<string, unknown>
  return Number.isInteger(l.productId) && Number.isInteger(l.quantity) && (l.quantity as number) > 0
}

/** Reads the saved cart, ignoring anything that belongs to another user or is malformed. */
function read(userId: string | null): CartLine[] {
  if (!userId) return []
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const saved: unknown = JSON.parse(raw)
    if (typeof saved !== 'object' || saved === null) return []
    const s = saved as { userId?: unknown; lines?: unknown }
    if (s.userId !== userId || !Array.isArray(s.lines)) return []
    return s.lines.filter(isLine)
  } catch {
    return []
  }
}

function write(userId: string, lines: CartLine[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, lines }))
  } catch {
    // Private mode or a full disk: the cart still works in memory.
  }
}

function toQuantity(q: number): number {
  return Number.isFinite(q) ? Math.floor(q) : 0
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const userId = session?.user.id ?? null
  const [state, setState] = useState(() => ({ userId, lines: read(userId) }))

  // A different user on the same device starts from their own saved cart.
  if (state.userId !== userId) setState({ userId, lines: read(userId) })

  useEffect(() => {
    if (state.userId !== null && state.userId === userId) write(state.userId, state.lines)
  }, [state, userId])

  const value = useMemo<Cart>(() => {
    const update = (fn: (lines: CartLine[]) => CartLine[]) => setState((s) => ({ ...s, lines: fn(s.lines) }))
    return {
      lines: state.userId === userId ? state.lines : [],
      add: (productId, quantity = 1) => {
        const q = toQuantity(quantity)
        if (q < 1) return
        update((lines) =>
          lines.some((l) => l.productId === productId)
            ? lines.map((l) => (l.productId === productId ? { ...l, quantity: l.quantity + q } : l))
            : [...lines, { productId, quantity: q }],
        )
      },
      setQuantity: (productId, quantity) => {
        const q = toQuantity(quantity)
        update((lines) =>
          q < 1
            ? lines.filter((l) => l.productId !== productId)
            : lines.map((l) => (l.productId === productId ? { ...l, quantity: q } : l)),
        )
      },
      remove: (productId) => update((lines) => lines.filter((l) => l.productId !== productId)),
      clear: () => update(() => []),
    }
  }, [state, userId])

  return <CartContext value={value}>{children}</CartContext>
}
