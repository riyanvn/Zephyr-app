import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import AdminLayout from './features/admin/AdminLayout'
import ByApartmentPage from './features/admin/ByApartmentPage'
import ByProductPage from './features/admin/ByProductPage'
import OrdersPage from './features/admin/OrdersPage'
import ProductsAdminPage from './features/admin/ProductsAdminPage'
import ResidentDetailPage from './features/admin/ResidentDetailPage'
import ResidentsPage from './features/admin/ResidentsPage'
import { AuthProvider } from './features/auth/AuthProvider'
import LoginPage from './features/auth/LoginPage'
import { RequireRole } from './features/auth/RequireRole'
import SignUpPage from './features/auth/SignUpPage'
import MyOrdersPage from './features/orders/MyOrdersPage'
import { CartProvider } from './features/shop/CartContext'
import CartPage from './features/shop/CartPage'
import ProductsPage from './features/shop/ProductsPage'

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
            path="/admin"
            element={
              <RequireRole role="admin">
                <AdminLayout />
              </RequireRole>
            }
          >
            <Route path="orders" element={<OrdersPage />} />
            <Route path="by-apartment" element={<ByApartmentPage />} />
            <Route path="by-product" element={<ByProductPage />} />
            <Route path="products" element={<ProductsAdminPage />} />
            <Route path="residents" element={<ResidentsPage />} />
            <Route path="residents/:id" element={<ResidentDetailPage />} />
          </Route>
          <Route path="/admin/*" element={<Navigate to="/admin/orders" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </CartProvider>
    </AuthProvider>
  )
}
