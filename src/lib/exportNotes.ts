// 料卡出口須知：伺服器專用工具（API Route 用，不得被 client component import）
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { getUserRoleWithPermissions } from '@/lib/admin'
import { getSettings } from '@/lib/settings'
import { EXPORT_NOTES_EDIT_PERMISSION, EXPORT_NOTES_VIEW_PERMISSION } from '@/types/exportNotes'

/** card_export_notes 全鎖（無 policy），讀寫一律走這個 client＋下面的權限檢查 */
export function getExportNotesDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  )
}

type AuthResult =
  | { ok: true; email: string; canEdit: boolean; permissions: string[] }
  | { ok: false; response: NextResponse }

const fail = (error: string, status: number) =>
  ({ ok: false as const, response: NextResponse.json({ error }, { status }) })

/** 'view'：看或編輯權限任一；'edit'：只認編輯權限。身分一律取自 session。 */
export async function authorizeExportNotes(level: 'view' | 'edit'): Promise<AuthResult> {
  const { data: { user } } = await createSupabaseServerClient().auth.getUser()
  if (!user?.email) return fail('登入已過期，請重新登入', 401)
  const { permissions } = await getUserRoleWithPermissions(user.email)
  const canEdit = permissions.includes(EXPORT_NOTES_EDIT_PERMISSION)
  const allowed = canEdit || (level === 'view' && permissions.includes(EXPORT_NOTES_VIEW_PERMISSION))
  if (!allowed) return fail('沒有出口須知的權限', 403)
  return { ok: true, email: user.email, canEdit, permissions }
}

/** 權限＋料卡可見性（只能看現役的角色，非現役料卡一律當作不存在，與首頁過濾規則相同） */
export async function authorizeCardExportNotes(level: 'view' | 'edit', equipmentId: string): Promise<AuthResult> {
  const auth = await authorizeExportNotes(level)
  if (!auth.ok) return auth
  const { data: card, error } = await getExportNotesDb()
    .from('equipment_cards').select('status').eq('equipment_id', equipmentId).maybeSingle()
  if (error) {
    console.error('[export-notes] card lookup error', error)
    return fail('讀取失敗，請再試一次', 500)
  }
  if (!card) return fail('找不到這張料卡', 404)
  if (!auth.permissions.includes('read_all_cards')) {
    const activeStatus = (await getSettings()).statuses[0] ?? '現役'
    if (card.status !== activeStatus) return fail('找不到這張料卡', 404)
  }
  return auth
}
