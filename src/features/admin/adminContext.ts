import { createContext, useContext } from 'react'
import type { AdminOrder } from '../../lib/grouping'

export type AdminData = {
  /** Orders after the shared filters; the By views also show pending only unless includeAll. */
  orders: AdminOrder[]
  /** Reload from the server, keeping the current list and filters on screen. */
  reload: () => Promise<void>
}

export const AdminContext = createContext<AdminData | null>(null)

export function useAdminData(): AdminData {
  const ctx = useContext(AdminContext)
  if (!ctx) throw new Error('useAdminData must be used inside <AdminLayout>')
  return ctx
}

export type AdminAlerts = {
  needsGroupCount: number
  refreshAlerts: () => Promise<void>
}

export const AdminAlertsContext = createContext<AdminAlerts | null>(null)

export function useAdminAlerts(): AdminAlerts {
  const ctx = useContext(AdminAlertsContext)
  if (!ctx) throw new Error('useAdminAlerts must be used inside <AdminLayout>')
  return ctx
}
