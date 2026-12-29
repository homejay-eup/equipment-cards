import { NextRequest, NextResponse } from 'next/server'
import { v2 as cloudinary } from 'cloudinary'
import { createClient } from '@supabase/supabase-js'
import { requireAdmin, getUserRoleWithPermissions } from '@/lib/admin'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { validateRichContent, type RichContentImage } from '@/lib/richContentValidation'
import { destroyOwnImages } from '@/lib/maintenanceCloudinary'
import { EXPORT_NOTE_IMAGE_FOLDER } from '@/types/exportNotes'

function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )
}

function getCloudinary() {
  cloudinary.config({
    cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
    api_key:    process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  })
  return cloudinary
}

// ── PATCH /api/cards/[id] ─────────────────────────────────────
// 更新料卡文字欄位（管理員）
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const supabaseClient = createSupabaseServerClient()
  const { data: { user } } = await supabaseClient.auth.getUser()
  if (!user?.email) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const { permissions } = await getUserRoleWithPermissions()
  const canEdit =
    permissions.includes('create_delete_cards') ||
    permissions.some(p => p.startsWith('edit_card_'))
  if (!canEdit) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const adminUser = user

  try {
    const body = await req.json()
    const {
      equipment_id: newId, name, category, vendor, status, tags, notes,
      notes_image_urls, notes_table_data,
      is_new, detail_photo_captions, net_weight, updated_fields,
    } = body

    const supabase = getSupabase()

    // 欄位層級過濾：根據 permissions 決定允許寫入的欄位
    const allowedUpdates: Record<string, unknown> = {}
    const isFullAdmin = permissions.includes('create_delete_cards')

    if (isFullAdmin || permissions.includes('edit_card_equipment_id')) {
      if (newId !== undefined) allowedUpdates.equipment_id_candidate = newId
    }
    if (isFullAdmin || permissions.includes('edit_card_name')) {
      if (name !== undefined) allowedUpdates.name = name?.trim()
    }
    if (isFullAdmin || permissions.includes('edit_card_category')) {
      if (category !== undefined) allowedUpdates.category = category || null
    }
    if (isFullAdmin || permissions.includes('edit_card_status')) {
      if (status !== undefined) allowedUpdates.status = status
    }
    if (isFullAdmin || permissions.includes('edit_card_vendor')) {
      if (vendor !== undefined) allowedUpdates.vendor = vendor?.trim() || null
    }
    if (isFullAdmin || permissions.includes('edit_card_tags')) {
      if (tags !== undefined) allowedUpdates.tags = Array.isArray(tags) ? tags : []
    }
    if (isFullAdmin || permissions.includes('edit_card_notes')) {
      // notes／notes_image_urls／notes_table_data 是同一份「備註」複合內容，只要三者之一有
      // 送到就整批用 validateRichContent 驗證後寫入，避免只改文字沒改圖片時把已存在的圖片
      // 意外清空（比照 PATCH /api/issues/[id] 對 description 三個欄位的處理方式）
      if (notes !== undefined || notes_image_urls !== undefined || notes_table_data !== undefined) {
        const notesValidation = validateRichContent({
          content: notes,
          image_urls: notes_image_urls,
          table_data: notes_table_data,
        })
        if (!notesValidation.ok) {
          return NextResponse.json({ error: notesValidation.error }, { status: notesValidation.status })
        }
        if (notes !== undefined) allowedUpdates.notes = notesValidation.content
        if (notes_image_urls !== undefined) allowedUpdates.notes_image_urls = notesValidation.images
        if (notes_table_data !== undefined) allowedUpdates.notes_table_data = notesValidation.table
      }
    }
    if (isFullAdmin || permissions.includes('edit_card_weight')) {
      if (net_weight !== undefined) allowedUpdates.net_weight = (typeof net_weight === 'number' && !isNaN(net_weight)) ? net_weight : null
    }
    if (isFullAdmin || permissions.includes('edit_card_is_new')) {
      if (typeof is_new === 'boolean') allowedUpdates.is_new = is_new
    }

    // 取出料號候選值（特殊處理，不直接進 update 物件）
    const resolvedNewId = allowedUpdates.equipment_id_candidate as string | undefined
    delete allowedUpdates.equipment_id_candidate

    // 若料號有變動，先確認新料號不重複
    if (resolvedNewId && resolvedNewId.trim() !== params.id) {
      const { data: existing } = await supabase
        .from('equipment_cards')
        .select('equipment_id')
        .eq('equipment_id', resolvedNewId.trim())
        .maybeSingle()
      if (existing) {
        return NextResponse.json({ error: '料號已存在' }, { status: 409 })
      }
    }

    // 只記錄實際被允許更新的欄位
    const allowedFieldNames = Object.keys(allowedUpdates)
    const filteredUpdatedFields = Array.isArray(updated_fields)
      ? updated_fields.filter(f => allowedFieldNames.includes(f) || (f === 'equipment_id' && resolvedNewId))
      : []

    const { data, error } = await supabase
      .from('equipment_cards')
      .update({
        ...(resolvedNewId && resolvedNewId.trim() !== params.id ? { equipment_id: resolvedNewId.trim() } : {}),
        ...allowedUpdates,
        updated_at: new Date().toISOString(),
        updated_by: adminUser.email ?? null,
        ...(filteredUpdatedFields.length > 0 ? { updated_fields: filteredUpdatedFields } : {}),
      })
      .eq('equipment_id', params.id)
      .select()
      .single()

    if (error) throw error

    // 合併 caption 更新（不影響 public_id / url）
    if (detail_photo_captions && typeof detail_photo_captions === 'object' && !Array.isArray(detail_photo_captions)) {
      const finalId = (newId && newId.trim() !== params.id) ? newId.trim() : params.id
      const { data: current } = await supabase
        .from('equipment_cards')
        .select('detail_photos')
        .eq('equipment_id', finalId)
        .single()
      if (current?.detail_photos) {
        const merged = (current.detail_photos as Array<{public_id: string; url: string; caption?: string}>).map(p => {
          const cap = (detail_photo_captions as Record<string, string>)[p.public_id]
          if (cap === undefined) return p
          if (!cap) return { ...p, caption: undefined }
          return { ...p, caption: cap }
        })
        await supabase.from('equipment_cards').update({ detail_photos: merged }).eq('equipment_id', finalId)
      }
    }

    return NextResponse.json(data)
  } catch (err) {
    console.error('[cards] update error', err)
    // 把資料庫實際錯誤帶回，方便使用者截圖回報時直接定位原因（此 API 僅限有編輯權限者呼叫）
    const e = err as { message?: string; code?: string } | null
    const detail = [e?.code, e?.message].filter(Boolean).join(' ')
    return NextResponse.json({ error: detail ? `更新失敗（${detail}）` : '更新失敗' }, { status: 500 })
  }
}

// ── DELETE /api/cards/[id] ────────────────────────────────────
// 刪除料卡（管理員）：同時清除 Cloudinary 所有照片
export async function DELETE(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  if (!await requireAdmin()) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  try {
    const supabase = getSupabase()
    const cdn = getCloudinary()

    // 1. 取得料卡（需要照片 public_id）
    const { data: card, error: fetchError } = await supabase
      .from('equipment_cards')
      .select('main_photo_public_id, detail_photos, weight_photo_public_id, weight_photos')
      .eq('equipment_id', params.id)
      .single()

    if (fetchError) throw fetchError

    // 2. 刪除 Cloudinary 照片（parallel）
    const publicIds: string[] = []
    if (card?.main_photo_public_id) publicIds.push(card.main_photo_public_id)
    const details: { public_id: string }[] = card?.detail_photos ?? []
    details.forEach(p => publicIds.push(p.public_id))
    if (card?.weight_photo_public_id) publicIds.push(card.weight_photo_public_id)
    const weightPhotos: { public_id: string }[] = card?.weight_photos ?? []
    weightPhotos.forEach(p => publicIds.push(p.public_id))

    await Promise.allSettled(
      publicIds.map(id => cdn.uploader.destroy(id))
    )

    // 出口須知會隨料卡一起刪除（ON DELETE CASCADE），先記下圖片，刪除成功後再清
    const { data: exportNotes, error: exportNotesError } = await supabase
      .from('card_export_notes')
      .select('content_image_urls')
      .eq('equipment_id', params.id)
    if (exportNotesError) console.error('[cards] export notes lookup error', exportNotesError)

    // 3. 刪除 Supabase 資料
    const { error: deleteError } = await supabase
      .from('equipment_cards')
      .delete()
      .eq('equipment_id', params.id)

    if (deleteError) throw deleteError

    await destroyOwnImages(
      (exportNotes ?? []).flatMap(n => (n.content_image_urls ?? []) as RichContentImage[]),
      '料卡已刪除', EXPORT_NOTE_IMAGE_FOLDER,
    )

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[cards] delete error', err)
    return NextResponse.json({ error: '刪除失敗' }, { status: 500 })
  }
}
