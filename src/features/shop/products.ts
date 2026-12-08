import { supabase } from '../../lib/supabase'

export type CustomerGroup = {
  id: number
  name: string
}

/** v1 admin shape kept until Task 6 updates admin product screens. */
export type Product = {
  id: number
  name: string
  price_paise: number
  description: string | null
  photo_path: string | null
  stock: number
  shown: boolean
}

export type CatalogueProduct = {
  product_id: number
  name: string
  description: string | null
  photo_path: string | null
  price_paise: number
  stock: number
}

export async function fetchMyGroups(): Promise<CustomerGroup[]> {
  const { data, error } = await supabase.rpc('my_groups')
  if (error) throw error
  return (data as CustomerGroup[] | null) ?? []
}

export async function fetchGroupCatalogue(groupId: number): Promise<CatalogueProduct[]> {
  const { data, error } = await supabase.rpc('group_catalogue', { p_group_id: groupId })
  if (error) throw error
  return (data as CatalogueProduct[] | null) ?? []
}

export function photoUrl(path: string): string {
  return supabase.storage.from('product-photos').getPublicUrl(path).data.publicUrl
}
