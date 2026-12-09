import { NavLink } from 'react-router-dom'
import { useCart } from './useCart'

const link = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 flex-1 items-center justify-center rounded-xl px-3 text-sm font-semibold ${
    isActive ? 'bg-forest text-white shadow-xs' : 'text-ink active:bg-white/80'
  }`

/** Products / cart / my orders switcher for resident pages. */
export function ShopNav() {
  const { lines } = useCart()
  // Items, not quantities: "Cart (0.75)" means nothing.
  const count = lines.length
  return (
    <nav aria-label="Shop" className="mb-6 flex gap-1.5 rounded-2xl border border-oat-border bg-oat p-1.5">
      <NavLink to="/" end className={link}>
        Products
      </NavLink>
      <NavLink to="/cart" className={link}>
        {count > 0 ? `Cart (${count})` : 'Cart'}
      </NavLink>
      <NavLink to="/orders" className={link}>
        My orders
      </NavLink>
    </nav>
  )
}
