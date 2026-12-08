import { NavLink } from 'react-router-dom'
import { useCart } from './useCart'

const link = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 flex-1 items-center justify-center rounded-lg px-3 text-sm font-semibold ${
    isActive
      ? 'bg-emerald-800 text-white'
      : 'bg-white text-stone-800 ring-1 ring-stone-300 active:bg-stone-100'
  }`

/** Products / cart / my orders switcher for resident pages. */
export function ShopNav() {
  const { lines } = useCart()
  const count = lines.reduce((n, l) => n + l.quantity, 0)
  return (
    <nav aria-label="Shop" className="mb-5 flex gap-2">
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
