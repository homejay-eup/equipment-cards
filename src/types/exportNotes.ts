import type { RichImage, TableData } from '@/components/tracker/richContentTypes'

export const EXPORT_NOTES_VIEW_PERMISSION = 'view_export_notes'
export const EXPORT_NOTES_EDIT_PERMISSION = 'edit_export_notes'

/** 圖片在 Cloudinary 的資料夾；存進資料庫的 public_id 一律是「資料夾/檔名」完整編號 */
export const EXPORT_NOTE_IMAGE_FOLDER = 'equipment-cards/export-notes'

export const ALL_COUNTRIES = '所有國家'
/** 新增時的快選；也可以直接輸入其他國家 */
export const EXPORT_COUNTRY_PRESETS = [ALL_COUNTRIES, '越南', '泰國', '馬來西亞', '印尼']
export const MAX_COUNTRY_LENGTH = 30

/** 整張都是空白格的表格視為沒有表格（從 Excel 貼到空白儲存格時會發生） */
export function dropBlankTable<T>(table: T): T | null {
  const rows = (table as { rows?: unknown } | null | undefined)?.rows
  const blank = Array.isArray(rows) && rows.every(r => Array.isArray(r) && r.every(c => typeof c === 'string' && !c.trim()))
  return blank ? null : table
}

export interface CardExportNote {
  country: string
  content: string | null
  content_image_urls: RichImage[]
  content_table_data: TableData | null
  updated_at: string
  updated_by: string | null
}
