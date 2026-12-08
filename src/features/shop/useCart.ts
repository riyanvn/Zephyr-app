import { createContext, useContext } from 'react'

export type CartLine = { productId: number; quantity: number }

export type Cart = {
  lines: CartLine[]
  add: (productId: number, quantity?: number) => void
  setQuantity: (productId: number, quantity: number) => void
  remove: (productId: number) => void
  clear: () => void
}

export const CartContext = createContext<Cart | null>(null)

export function useCart(): Cart {
  const ctx = useContext(CartContext)
  if (!ctx) throw new Error('useCart must be used inside <CartProvider>')
  return ctx
}
