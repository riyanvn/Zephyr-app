import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import AdminLayout from './features/admin/AdminLayout'
import ByCustomerPage from './features/admin/ByCustomerPage'
import ByGroupPage from './features/admin/ByGroupPage'
import ByProductPage from './features/admin/ByProductPage'
import CustomerDetailPage from './features/admin/CustomerDetailPage'
import CustomersPage from './features/admin/CustomersPage'
import GroupDetailPage from './features/admin/GroupDetailPage'
import GroupsPage from './features/admin/GroupsPage'
import NewOrderPage from './features/admin/NewOrderPage'
import OrdersPage from './features/admin/OrdersPage'
import ProductsAdminPage from './features/admin/ProductsAdminPage'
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
            <Route path="by-group" element={<ByGroupPage />} />
            <Route path="by-customer" element={<ByCustomerPage />} />
            <Route path="by-product" element={<ByProductPage />} />
            <Route path="new-order" element={<NewOrderPage />} />
            <Route path="products" element={<ProductsAdminPage />} />
            <Route path="customers" element={<CustomersPage />} />
            <Route path="customers/:id" element={<CustomerDetailPage />} />
            <Route path="groups" element={<GroupsPage />} />
            <Route path="groups/:id" element={<GroupDetailPage />} />
          </Route>
          <Route path="/admin/*" element={<Navigate to="/admin/orders" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </CartProvider>
    </AuthProvider>
  )
}
