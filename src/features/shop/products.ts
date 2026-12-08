import { supabase } from '../../lib/supabase'

export type Product = {
  id: number
  name: string
  price_paise: number
  description: string | null
  photo_path: string | null
  stock: number
  shown: boolean
}

/** Residents only receive shown products; row level security does the filtering. */
export async function fetchProducts(): Promise<Product[]> {
  const { data, error } = await supabase.from('products').select('*').order('name')
  if (error) throw error
  return (data as Product[] | null) ?? []
}

export function photoUrl(path: string): string {
  return supabase.storage.from('product-photos').getPublicUrl(path).data.publicUrl
}
