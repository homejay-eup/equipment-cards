import { NextRequest, NextResponse } from 'next/server'
import { authorizeCardExportNotes, getExportNotesDb } from '@/lib/exportNotes'
import { destroyOwnImages } from '@/lib/maintenanceCloudinary'
import { validateRichContent, type RichContentImage } from '@/lib/richContentValidation'
import { dropBlankTable, EXPORT_NOTE_IMAGE_FOLDER, MAX_COUNTRY_LENGTH } from '@/types/exportNotes'

export const dynamic = 'force-dynamic'

const COLUMNS = 'country, content, content_image_urls, content_table_data, updated_at, updated_by'
type Ctx = { params: { id: string } }

const err = (error: string, status: number) => NextResponse.json({ error }, { status })

function serverError(action: string, error: unknown) {
  console.error(`[export-notes] ${action} error`, error)
  return err(`${action}失敗，請再試一次`, 500)
}

function parseCountry(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const country = value.trim()
  return country && country.length <= MAX_COUNTRY_LENGTH ? country : null
}

async function readBody(req: NextRequest): Promise<Record<string, unknown> | null> {
  const body = await req.json().catch(() => null)
  return body && typeof body === 'object' && !Array.isArray(body) ? body : null
}

function parseContent(body: Record<string, unknown>) {
  const result = validateRichContent({
    content: body.content, image_urls: body.content_image_urls, table_data: dropBlankTable(body.content_table_data),
  }, { requireNonEmpty: true, emptyErrorMessage: '請填寫內容（文字、圖片、表格至少一項）' })
  if (!result.ok) return { ok: false as const, response: err(result.error, result.status) }
  // 只收本功能上傳的圖片：否則之後移除圖片時，可能刪到別的功能正在用的檔案
  const own = result.images.every(img =>
    img.public_id.startsWith(`${EXPORT_NOTE_IMAGE_FOLDER}/`) && img.url.includes(`/${img.public_id}.`))
  if (!own) return { ok: false as const, response: err('圖片資料格式錯誤', 400) }
  return {
    ok: true as const,
    fields: {
      content: result.content,
      content_image_urls: result.images.map(({ public_id, url }) => ({ public_id, url })),
      content_table_data: result.table,
    },
  }
}

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const auth = await authorizeCardExportNotes('view', params.id)
    if (!auth.ok) return auth.response
    const { data, error } = await getExportNotesDb()
      .from('card_export_notes').select(COLUMNS).eq('equipment_id', params.id)
      .order('created_at', { ascending: true })
    if (error) return serverError('讀取', error)
    return NextResponse.json({ notes: data ?? [], canEdit: auth.canEdit }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (e) { return serverError('讀取', e) }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const auth = await authorizeCardExportNotes('edit', params.id)
    if (!auth.ok) return auth.response
    const body = await readBody(req)
    const country = parseCountry(body?.country)
    if (!body || !country) return err(`請填寫國家（最多 ${MAX_COUNTRY_LENGTH} 字）`, 400)
    const parsed = parseContent(body)
    if (!parsed.ok) return parsed.response
    const { data, error } = await getExportNotesDb()
      .from('card_export_notes')
      .insert({ equipment_id: params.id, country, ...parsed.fields, updated_by: auth.email })
      .select(COLUMNS).single()
    // 主鍵是「料號＋國家」：重複送出不會多一筆
    if (error?.code === '23505') return err(`「${country}」已經有出口須知，請改用「修改」`, 409)
    if (error) return serverError('儲存', error)
    return NextResponse.json({ note: data })
  } catch (e) { return serverError('儲存', e) }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const auth = await authorizeCardExportNotes('edit', params.id)
    if (!auth.ok) return auth.response
    const body = await readBody(req)
    const country = parseCountry(body?.country)
    if (!body || !country) return err('缺少國家', 400)
    const parsed = parseContent(body)
    if (!parsed.ok) return parsed.response

    const db = getExportNotesDb()
    const { data: old, error: oldError } = await db.from('card_export_notes')
      .select('content_image_urls').eq('equipment_id', params.id).eq('country', country).maybeSingle()
    if (oldError) return serverError('儲存', oldError)
    if (!old) return err('這則出口須知已被刪除，請重新打開料卡', 404)

    const { data, error } = await db.from('card_export_notes')
      .update({ ...parsed.fields, updated_at: new Date().toISOString(), updated_by: auth.email })
      .eq('equipment_id', params.id).eq('country', country)
      .select(COLUMNS).maybeSingle()
    if (error) return serverError('儲存', error)
    if (!data) return err('這則出口須知已被刪除，請重新打開料卡', 404)

    // 資料寫入成功後才清掉被移除的圖片；清不掉只記錄，不影響已儲存的內容
    const kept = new Set(parsed.fields.content_image_urls.map(i => i.public_id))
    const removed = ((old.content_image_urls ?? []) as RichContentImage[]).filter(i => !kept.has(i.public_id))
    await destroyOwnImages(removed, '出口須知已儲存', EXPORT_NOTE_IMAGE_FOLDER)
    return NextResponse.json({ note: data })
  } catch (e) { return serverError('儲存', e) }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  try {
    const auth = await authorizeCardExportNotes('edit', params.id)
    if (!auth.ok) return auth.response
    const country = parseCountry((await readBody(req))?.country)
    if (!country) return err('缺少國家', 400)
    const { data, error } = await getExportNotesDb().from('card_export_notes')
      .delete().eq('equipment_id', params.id).eq('country', country)
      .select('content_image_urls')
    if (error) return serverError('刪除', error)
    const images = (data ?? []).flatMap(r => (r.content_image_urls ?? []) as RichContentImage[])
    await destroyOwnImages(images, '出口須知已刪除', EXPORT_NOTE_IMAGE_FOLDER)
    return NextResponse.json({ ok: true })
  } catch (e) { return serverError('刪除', e) }
}
