import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { AuthProvider } from './features/auth/AuthProvider'
import { useAuth } from './features/auth/useAuth'
import LoginPage from './features/auth/LoginPage'
import { RequireRole } from './features/auth/RequireRole'
import SignUpPage from './features/auth/SignUpPage'
import MyOrdersPage from './features/orders/MyOrdersPage'
import { CartProvider } from './features/shop/CartContext'
import CartPage from './features/shop/CartPage'
import ProductsPage from './features/shop/ProductsPage'

function Placeholder({ title }: { title: string }) {
  const { profile } = useAuth()
  return (
    <Layout>
      <h1 className="text-2xl font-bold">{title}</h1>
      {profile && (
        <p className="mt-2 text-stone-600">
          Signed in as {profile.full_name} ({profile.apartment})
        </p>
      )}
    </Layout>
  )
}

const resident = (page: ReactNode) => <RequireRole role="resident">{page}</RequireRole>

export default function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignUpPage />} />
          <Route path="/" element={resident(<ProductsPage />)} />
          <Route path="/cart" element={resident(<CartPage />)} />
          <Route path="/orders" element={resident(<MyOrdersPage />)} />
          <Route
            path="/admin/orders"
            element={
              <RequireRole role="admin">
                <Placeholder title="Admin: orders" />
              </RequireRole>
            }
          />
          <Route path="/admin/*" element={<Navigate to="/admin/orders" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </CartProvider>
    </AuthProvider>
  )
}
