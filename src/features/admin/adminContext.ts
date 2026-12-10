import { createContext, useContext } from 'react'
import type { AdminOrder } from '../../lib/grouping'

export type AdminData = {
  /** Orders after the shared filters; the By views can also be narrowed to pending only. */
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

/** Just the reload, which never changes, so order cards do not redraw when the list is filtered. */
export const AdminReloadContext = createContext<(() => Promise<void>) | null>(null)

export function useAdminReload(): () => Promise<void> {
  const reload = useContext(AdminReloadContext)
  if (!reload) throw new Error('useAdminReload must be used inside <AdminLayout>')
  return reload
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
