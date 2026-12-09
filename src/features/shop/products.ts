import { supabase } from '../../lib/supabase'

export type CustomerGroup = {
  id: number
  name: string
}

export type CatalogueProduct = {
  product_id: number
  name: string
  description: string | null
  photo_path: string | null
  price_paise: number
  stock: number
  unit: string
  /** Quantities are ordered in multiples of this (0.25 kg, 1 piece). */
  increment: number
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
