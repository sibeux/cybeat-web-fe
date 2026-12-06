export interface AdminCategory {
  id: number
  name: string
  cover: string | null
}

export interface AdminAlbum {
  id: number
  name: string
  author: string
  cover: string | null
  have_disc: number
  is_private: number
  category_ids?: number[]
}

export interface UpdateCatalogCommand {
  type: 'album' | 'category'
  id: number
  name: string
  cover: string
  author?: string
  have_disc?: boolean
  is_private?: boolean
  category_ids?: number[]
  album_ids?: number[]
}
