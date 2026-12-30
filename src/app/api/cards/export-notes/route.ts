import { NextResponse } from 'next/server'
import { authorizeExportNotes, getExportNotesDb } from '@/lib/exportNotes'
import { getSettings } from '@/lib/settings'

export const dynamic = 'force-dynamic'

/** Supabase 單次最多回 1000 筆，所以分頁讀 */
const PAGE = 1000
const COLUMNS = 'equipment_id, country, content, content_image_urls, content_table_data, updated_at, updated_by, equipment_cards!inner(status)'

/** 一次讀回看得到的全部出口須知，讓開料卡時不用逐張等。權限與可見範圍和單張讀取相同。 */
export async function GET() {
  try {
    const auth = await authorizeExportNotes('view')
    if (!auth.ok) return auth.response
    const activeStatus = auth.permissions.includes('read_all_cards') ? null : (await getSettings()).statuses[0] ?? '現役'
    const notes: Record<string, unknown>[] = []
    for (let from = 0; ; from += PAGE) {
      let query = getExportNotesDb().from('card_export_notes').select(COLUMNS)
      if (activeStatus !== null) query = query.eq('equipment_cards.status', activeStatus)
      const { data, error } = await query
        .order('created_at', { ascending: true }).order('equipment_id').order('country')
        .range(from, from + PAGE - 1)
      if (error) throw error
      // equipment_cards 只用來過濾狀態，不回傳
      for (const row of data ?? []) notes.push({ ...row, equipment_cards: undefined })
      if ((data ?? []).length < PAGE) break
    }
    return NextResponse.json({ notes, canEdit: auth.canEdit }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (e) {
    console.error('[export-notes] list error', e)
    return NextResponse.json({ error: '讀取失敗，請再試一次' }, { status: 500 })
  }
}
