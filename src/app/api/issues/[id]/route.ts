import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { v2 as cloudinary } from 'cloudinary'
import { requirePermission, getUserRoleWithPermissions } from '@/lib/admin'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { validateRichContent } from '@/lib/richContentValidation'

function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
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

function normalizeIssue(raw: Record<string, unknown>) {
  const emails = ((raw.issue_assignees ?? []) as { user_email: string }[]).map(
    (a) => a.user_email,
  )
  return {
    ...raw,
    assignee_emails: emails,
    assignees: emails.map((e) => e.split('@')[0]),
  }
}

// ── GET /api/issues/[id] ──────────────────────────────────────
// 查詢單筆議題（含 assignees + updates）
// 權限：view_tracker
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  const user = await requirePermission('view_tracker')
  if (!user) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  try {
    const supabase = getSupabase()

    const { data: issue, error } = await supabase
      .from('issues')
      .select(`
        id, title, type, priority, status, due_date, description, tags,
        description_image_urls, description_table_data,
        created_by, created_at, updated_at, updated_by, sort_order, is_pinned,
        issue_assignees(user_email),
        issue_updates(id, content, image_urls, table_data, created_by, created_at, updated_at)
      `)
      .eq('id', params.id)
      .order('created_at', { referencedTable: 'issue_updates', ascending: false })
      .single()

    if (error) {
      if (error.code === 'PGRST116') {
        return NextResponse.json({ error: '找不到議題' }, { status: 404 })
      }
      throw error
    }

    return NextResponse.json(normalizeIssue(issue as Record<string, unknown>))
  } catch (err) {
    console.error('[issues] get error', err)
    return NextResponse.json({ error: '查詢失敗' }, { status: 500 })
  }
}

// ── PATCH /api/issues/[id] ────────────────────────────────────
// 更新議題欄位
// 權限：本人（created_by = 當前 email）或有 create_issues 權限
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  // 一次取得 user + permissions，避免重複 DB 往返
  const supabase = createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { permissions } = await getUserRoleWithPermissions()

  if (!permissions.includes('view_tracker')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const canCreateIssues = permissions.includes('create_issues')

  try {
    const adminClient = getSupabase()

    // 取得議題確認存在並檢查權限
    const { data: issue, error: fetchError } = await adminClient
      .from('issues')
      .select('id, created_by, status, sort_order')
      .eq('id', params.id)
      .single()

    if (fetchError || !issue) {
      return NextResponse.json({ error: '找不到議題' }, { status: 404 })
    }

    const isAuthor = issue.created_by === user.email

    const body = await req.json()
    const {
      title, type, priority, status, due_date, description, tags, assignees, is_pinned,
      description_image_urls, description_table_data,
    } = body

    // 狀態更新（拖曳換欄）：有 view_tracker 即可，部門成員都能操作
    // 其他欄位更新：本人 或 有 create_issues
    const hasFullEdit = isAuthor || canCreateIssues
    const onlyStatusOrPinUpdate =
      (status !== undefined || is_pinned !== undefined) &&
      title === undefined && type === undefined && priority === undefined &&
      due_date === undefined && description === undefined && tags === undefined &&
      assignees === undefined &&
      description_image_urls === undefined && description_table_data === undefined

    if (!onlyStatusOrPinUpdate && !hasFullEdit) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const updateFields: Record<string, unknown> = {}
    if (hasFullEdit) {
      if (title !== undefined) updateFields.title = title.trim()
      if (type !== undefined) updateFields.type = type.trim()
      if (priority !== undefined) updateFields.priority = priority
      if (due_date !== undefined) updateFields.due_date = due_date ?? null
      if (tags !== undefined) updateFields.tags = Array.isArray(tags) ? tags : []

      // description 整組（文字＋圖片＋表格）共用同一套驗證規則，跟 issue_updates 一致；
      // 只有呼叫端有送這三者之一時才驗證/寫入，避免沒送的欄位被誤覆蓋成空值。
      if (description !== undefined || description_image_urls !== undefined || description_table_data !== undefined) {
        const descriptionValidation = validateRichContent({
          content: description,
          image_urls: description_image_urls,
          table_data: description_table_data,
        })
        if (!descriptionValidation.ok) {
          return NextResponse.json({ error: descriptionValidation.error }, { status: descriptionValidation.status })
        }
        if (description !== undefined) updateFields.description = descriptionValidation.content
        if (description_image_urls !== undefined) updateFields.description_image_urls = descriptionValidation.images
        if (description_table_data !== undefined) updateFields.description_table_data = descriptionValidation.table
      }
    }
    if (status !== undefined) {
      updateFields.status = status
      // 換到別的欄位（拖曳／編輯視窗／狀態下拉選單皆適用）：固定放在目標欄位最上方
      if (status !== issue.status) {
        const { data: topIssue } = await adminClient
          .from('issues')
          .select('sort_order')
          .eq('status', status)
          .order('sort_order', { ascending: true, nullsFirst: false })
          .limit(1)
          .maybeSingle()
        updateFields.sort_order = typeof topIssue?.sort_order === 'number' ? topIssue.sort_order - 1000 : 1000
      }
    }
    if (is_pinned !== undefined) updateFields.is_pinned = Boolean(is_pinned)

    if (Object.keys(updateFields).length > 0) {
      updateFields.updated_by = user.email
      const { error: updateError } = await adminClient
        .from('issues')
        .update(updateFields)
        .eq('id', params.id)

      if (updateError) throw updateError
    }

    // 更新負責人清單（僅 hasFullEdit 者可操作）
    if (hasFullEdit && Array.isArray(assignees)) {
      const { error: deleteError } = await adminClient
        .from('issue_assignees')
        .delete()
        .eq('issue_id', params.id)

      if (deleteError) {
        console.error('[issues] assignees delete error', deleteError)
        return NextResponse.json(
          { error: '議題已更新，但負責人同步失敗，請重新編輯', partial: true },
          { status: 500 },
        )
      }

      if (assignees.length > 0) {
        const rows = assignees.map((email: string) => ({
          issue_id: params.id,
          user_email: email,
        }))
        const { error: insertError } = await adminClient
          .from('issue_assignees')
          .insert(rows)

        if (insertError) {
          console.error('[issues] assignees insert error', insertError)
          return NextResponse.json(
            { error: '議題已更新，但負責人同步失敗，請重新編輯', partial: true },
            { status: 500 },
          )
        }
      }
    }

    // 回傳最新議題資料
    const { data: updated, error: refetchError } = await adminClient
      .from('issues')
      .select(`
        id, title, type, priority, status, due_date, description, tags,
        description_image_urls, description_table_data,
        created_by, created_at, updated_at, updated_by, sort_order, is_pinned,
        issue_assignees(user_email),
        issue_updates(id, content, image_urls, table_data, created_by, created_at, updated_at)
      `)
      .eq('id', params.id)
      .order('created_at', { referencedTable: 'issue_updates', ascending: false })
      .single()

    if (refetchError) throw refetchError

    return NextResponse.json(normalizeIssue(updated as Record<string, unknown>))
  } catch (err) {
    console.error('[issues] update error', err)
    return NextResponse.json({ error: '更新失敗' }, { status: 500 })
  }
}

// ── DELETE /api/issues/[id] ───────────────────────────────────
// 刪除議題（前端需通過 ConfirmDialog 確認後才呼叫）
// 權限：本人（created_by = 當前 email）或有 create_issues 權限
// （跟前端 IssueDetailDialog／IssueExpandedContent 的 canDelete 判斷一致）
export async function DELETE(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  const supabase = createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { permissions } = await getUserRoleWithPermissions()
  if (!permissions.includes('view_tracker')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const canCreateIssues = permissions.includes('create_issues')

  try {
    const adminClient = getSupabase()

    const { data: issue, error: fetchError } = await adminClient
      .from('issues')
      .select('id, created_by, description_image_urls')
      .eq('id', params.id)
      .single()

    if (fetchError || !issue) {
      return NextResponse.json({ error: '找不到議題' }, { status: 404 })
    }

    const isAuthor = issue.created_by === user.email

    if (!isAuthor && !canCreateIssues) {
      return NextResponse.json({ error: '只有建立者或有「建立任務」權限的人可以刪除' }, { status: 403 })
    }

    // 刪除議題前先撈出議題本身「說明」欄位的圖片＋所有更新紀錄的圖片，best effort 清除
    // Cloudinary（避免孤兒圖片累積）。這是不可逆的破壞性操作，使用者已在前端 ConfirmDialog
    // 確認過，這裡不需要把 Cloudinary 清除的成功/失敗結果額外回報給前端
    // （跟單筆刪除更新紀錄的情境不同）。
    const { data: updatesWithImages } = await adminClient
      .from('issue_updates')
      .select('image_urls')
      .eq('issue_id', params.id)

    const descriptionImages = (issue.description_image_urls ?? []) as { public_id: string; url: string }[]
    const allImages = [
      ...descriptionImages,
      ...(updatesWithImages ?? []).flatMap((u) => (u.image_urls ?? []) as { public_id: string; url: string }[]),
    ]

    if (allImages.length > 0) {
      const results = await Promise.allSettled(
        allImages.map((img) => getCloudinary().uploader.destroy(img.public_id)),
      )
      const failedCount = results.filter((r) => r.status === 'rejected').length
      if (failedCount > 0) {
        console.error(`[issues] 刪除議題時 Cloudinary 圖片清除失敗 ${failedCount}/${allImages.length} 張`)
      }
    }

    // CASCADE 會自動刪除 issue_assignees 與 issue_updates
    const { error: deleteError } = await adminClient
      .from('issues')
      .delete()
      .eq('id', params.id)

    if (deleteError) throw deleteError

    return new NextResponse(null, { status: 204 })
  } catch (err) {
    console.error('[issues] delete error', err)
    return NextResponse.json({ error: '刪除失敗' }, { status: 500 })
  }
}
