import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { requirePermission } from '@/lib/admin'

function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  )
}

const VALID_PERMISSION_KEYS = [
  'read_all_cards', 'read_active_only', 'read_documents', 'read_notes', 'read_vendor',
  'read_updated_by', 'read_updated_content', 'read_tags', 'read_weight', 'read_created_at', 'read_updated_at',
  'use_bookmarks', 'filter_all_statuses', 'filter_no_photo',
  'create_delete_cards',
  'edit_card_equipment_id', 'edit_card_name', 'edit_card_category', 'edit_card_status',
  'edit_card_vendor', 'edit_card_tags', 'edit_card_notes', 'edit_card_weight',
  'edit_card_documents', 'edit_card_is_new', 'edit_card_main_photo', 'edit_card_detail_photos',
  'manage_users', 'manage_roles', 'use_groups',
  'view_tracker', 'view_my_tasks', 'create_issues', 'tracker_edit_issue',
  'manage_subfilter_tags',
  'view_quotes', 'view_quotes_manager_price', 'edit_quotes',
  'view_standard_prices', 'edit_standard_prices',
  'manage_documents',
  'view_analytics',
  'view_own_packages', 'edit_own_packages', 'share_own_packages', 'view_shared_packages',
  'manage_maintenance_info',
  'print_cards',
  'view_export_notes', 'edit_export_notes',
  'view_residual', 'edit_residual',
  'view_inventory', 'view_inventory_barcodes', 'refresh_inventory', 'export_stocktake', 'view_erp_inventory', 'upload_erp_inventory',
  'view_inventory_transfers', 'view_inventory_idle_tech',
]

// GET /api/roles/[id]/permissions
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  const hasPermission =
    (await requirePermission('manage_roles')) ||
    (await requirePermission('manage_users'))
  if (!hasPermission) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { id } = params
  const supabase = getSupabase()

  const { data, error } = await supabase
    .from('role_permissions')
    .select('permission_key')
    .eq('role_id', id)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const permissions = (data ?? [])
    .map((p) => p.permission_key)
    .filter((k) => VALID_PERMISSION_KEYS.includes(k))
  return NextResponse.json({ permissions })
}

// PUT /api/roles/[id]/permissions
export async function PUT(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  if (!await requirePermission('manage_roles')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { id } = params
  const { permissions } = await req.json()

  if (!Array.isArray(permissions)) {
    return NextResponse.json({ error: 'permissions 必須為陣列' }, { status: 400 })
  }

  // 驗證所有 permission_key 合法
  const invalid = permissions.filter((k) => !VALID_PERMISSION_KEYS.includes(k))
  if (invalid.length > 0) {
    return NextResponse.json({ error: `無效的 permission_key：${invalid.join(', ')}` }, { status: 400 })
  }

  // read_all_cards 與 read_active_only 互斥：保留 read_active_only，移除 read_all_cards（保守策略）
  let finalPermissions: string[] = [...permissions]
  if (finalPermissions.includes('read_all_cards') && finalPermissions.includes('read_active_only')) {
    finalPermissions = finalPermissions.filter((k) => k !== 'read_all_cards')
  }

  const supabase = getSupabase()

  // 確認角色存在，同時取出 is_system 與 level
  const { data: role, error: fetchError } = await supabase
    .from('roles')
    .select('id, is_system, level')
    .eq('id', id)
    .single()

  if (fetchError || !role) {
    return NextResponse.json({ error: '找不到角色' }, { status: 404 })
  }

  // super_admin 系統角色的核心權限必須保留
  if (role.is_system === true && role.level === 'super_admin') {
    const corePermissions = ['manage_roles', 'manage_users']
    for (const perm of corePermissions) {
      if (!finalPermissions.includes(perm)) {
        finalPermissions.push(perm)
      }
    }
  }

  // 覆寫：先刪除再插入
  const { error: deleteError } = await supabase
    .from('role_permissions')
    .delete()
    .eq('role_id', id)

  if (deleteError) {
    return NextResponse.json({ error: deleteError.message }, { status: 500 })
  }

  if (finalPermissions.length > 0) {
    const rows = finalPermissions.map((key) => ({ role_id: id, permission_key: key }))
    const { error: insertError } = await supabase.from('role_permissions').insert(rows)
    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 500 })
    }
  }

  return NextResponse.json({ success: true, permissions: finalPermissions })
}
