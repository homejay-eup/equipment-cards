import { NextRequest, NextResponse } from 'next/server'
import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { getUserRoleWithPermissions } from '@/lib/admin'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { DEFAULT_SETTINGS } from '@/types/equipment'

// 首頁主要標籤（分類＋廠商標籤）的維護。改分類名稱會一併改料卡與次級篩選標籤。
export const dynamic = 'force-dynamic'

const PENDING_KEY = 'categoryRenamePending'
const RESERVED = ['全部', '未分類']

interface Rename { from: string; to: string }
interface SavePlan {
  categories: string[]
  renames: Rename[]
  vendorTags: string[] | null
  baseCategories: string[]   // 寫入前的清單，補完改名時用來判斷期間有沒有人改過
  baseVendorTags: string[]
}

function getService() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  )
}

async function authorize() {
  const { data: { user } } = await createSupabaseServerClient().auth.getUser()
  if (!user?.email) return null
  const { permissions } = await getUserRoleWithPermissions(user.email)
  if (!permissions.includes('manage_roles') && !permissions.includes('edit_card_category')) return null
  return { email: user.email, canEditVendors: permissions.includes('read_vendor') }
}

// 讀取失敗一律丟錯，不可拿預設值頂替（否則儲存會蓋掉真正的清單）
async function readState(db: SupabaseClient) {
  const { data, error } = await db
    .from('app_settings')
    .select('key, value')
    .in('key', ['categories', 'vendorTags', PENDING_KEY])
  if (error) throw new Error(error.message)
  const map = new Map((data ?? []).map(r => [r.key as string, r.value]))
  const list = (key: 'categories' | 'vendorTags') => {
    const v = map.get(key)
    return Array.isArray(v) ? (v as string[]) : DEFAULT_SETTINGS[key]
  }
  return {
    categories: list('categories'),
    vendorTags: list('vendorTags'),
    pending: (map.get(PENDING_KEY) as SavePlan | undefined) ?? null,
  }
}

// 全部料卡的分類／廠商張數（不受看卡權限限制；分頁讀取避免 1000 筆上限）
async function readCounts(db: SupabaseClient) {
  const categoryCounts: Record<string, number> = {}
  const vendorCounts: Record<string, number> = {}
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('equipment_cards')
      .select('category, vendor')
      .order('equipment_id')
      .range(from, from + 999)
    if (error) throw new Error(error.message)
    for (const row of data ?? []) {
      if (row.category) categoryCounts[row.category] = (categoryCounts[row.category] ?? 0) + 1
      if (row.vendor) vendorCounts[row.vendor] = (vendorCounts[row.vendor] ?? 0) + 1
    }
    if ((data ?? []).length < 1000) break
  }
  return { categoryCounts, vendorCounts }
}

// 每一步都可重複執行：中途失敗時保留 pending 紀錄，之後照同一份計畫補完
async function applyPlan(db: SupabaseClient, plan: SavePlan, email: string) {
  const check = ({ error }: { error: { message: string } | null }) => {
    if (error) throw new Error(error.message)
  }

  for (const { from, to } of plan.renames) {
    check(await db.from('equipment_cards').update({ category: to, updated_by: email, updated_fields: ['分類'] }).eq('category', from))

    // 目標名稱若殘留舊的同名次級標籤，先移除來源端重複列，避免唯一鍵衝突
    const existing = await db.from('category_subfilter_tags').select('tag').eq('category', to)
    check(existing)
    const dup = (existing.data ?? []).map(r => r.tag as string)
    if (dup.length > 0) {
      check(await db.from('category_subfilter_tags').delete().eq('category', from).in('tag', dup))
    }
    check(await db.from('category_subfilter_tags').update({ category: to }).eq('category', from))
  }

  check(await db.from('app_settings').upsert({ key: 'categories', value: plan.categories }, { onConflict: 'key' }))
  if (plan.vendorTags) {
    check(await db.from('app_settings').upsert({ key: 'vendorTags', value: plan.vendorTags }, { onConflict: 'key' }))
  }
  if (plan.renames.length > 0) {
    check(await db.from('app_settings').delete().eq('key', PENDING_KEY))
  }
}

const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string')
const sameList = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b)
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

export async function GET() {
  const auth = await authorize()
  if (!auth) return bad('沒有權限', 403)
  try {
    const db = getService()
    const [state, counts] = await Promise.all([readState(db), readCounts(db)])
    return NextResponse.json({
      categories: state.categories,
      categoryCounts: counts.categoryCounts,
      canEditVendors: auth.canEditVendors,
      vendorTags: auth.canEditVendors ? state.vendorTags : [],
      vendorCounts: auth.canEditVendors ? counts.vendorCounts : {},
      pendingRenames: state.pending?.renames ?? [],
    })
  } catch {
    return bad('讀取失敗', 500)
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await authorize()
  if (!auth) return bad('沒有權限', 403)

  const body = await req.json().catch(() => null)
  if (!body) return bad('參數錯誤')

  try {
    const db = getService()
    const state = await readState(db)

    // 補完上次沒做完的改名
    if (body.resume === true) {
      if (!state.pending) return bad('沒有需要補完的改名', 409)
      // 期間若有人用料卡視窗的舊齒輪改過清單，只把舊名換成新名，不整份蓋掉
      const pending = state.pending
      if (!sameList(state.categories, pending.baseCategories)) {
        const renamed = new Map(pending.renames.map(r => [r.from, r.to]))
        pending.categories = Array.from(new Set(state.categories.map(c => renamed.get(c) ?? c)))
      }
      if (!sameList(state.vendorTags, pending.baseVendorTags)) pending.vendorTags = null
      await applyPlan(db, pending, auth.email)
      return NextResponse.json({ success: true })
    }
    if (state.pending) return bad('上次的改名還沒完成，請關閉視窗後重新打開', 409)

    const { categories: rawCategories, vendorTags: rawVendors, renames, baseCategories, baseVendorTags } = body
    if (!isStringList(rawCategories) || !isStringList(baseCategories) || !Array.isArray(renames)) return bad('參數錯誤')
    if (!sameList(baseCategories, state.categories)) return bad('分類清單已被別人改過，請關閉視窗後重新打開', 409)

    const categories = rawCategories.map(c => c.trim())
    if (categories.some(c => !c)) return bad('名稱不可空白')
    if (new Set(categories).size !== categories.length) return bad('分類名稱重複')
    for (const name of categories.filter(c => !state.categories.includes(c))) {
      if (RESERVED.includes(name)) return bad(`「${name}」是系統保留名稱`)
      if (/[,/]/.test(name)) return bad(`「${name}」不可包含逗號或斜線`)
    }

    const plan: SavePlan = {
      categories, renames: [], vendorTags: null,
      baseCategories: state.categories, baseVendorTags: state.vendorTags,
    }

    if (renames.length > 0) {
      const { categoryCounts } = await readCounts(db)
      for (const r of renames as Rename[]) {
        if (typeof r?.from !== 'string' || typeof r?.to !== 'string') return bad('參數錯誤')
        const { from, to } = r
        if (!state.categories.includes(from) || !categories.includes(to)) return bad('改名內容不正確')
        if (categories.includes(from)) return bad(`「${from}」同時被改名又保留，請分兩次儲存`)
        if (state.categories.includes(to) || categoryCounts[to]) return bad(`「${to}」已經在使用中，不能改成這個名稱`)
        plan.renames.push({ from, to })
      }
      if (new Set(plan.renames.map(r => r.from)).size !== plan.renames.length ||
          new Set(plan.renames.map(r => r.to)).size !== plan.renames.length) {
        return bad('改名內容重複')
      }
    }

    if (rawVendors !== undefined) {
      if (!auth.canEditVendors) return bad('沒有權限修改廠商標籤', 403)
      if (!isStringList(rawVendors) || !isStringList(baseVendorTags)) return bad('參數錯誤')
      if (!sameList(baseVendorTags, state.vendorTags)) return bad('廠商標籤已被別人改過，請關閉視窗後重新打開', 409)
      if (rawVendors.some(v => !v.trim()) || new Set(rawVendors).size !== rawVendors.length) return bad('廠商標籤空白或重複')
      plan.vendorTags = rawVendors
    }

    // 用 insert：同時有兩個改名時，後到的會被擋下，不會蓋掉前一份補完紀錄
    if (plan.renames.length > 0) {
      const { error } = await db.from('app_settings').insert({ key: PENDING_KEY, value: plan })
      if (error) return bad('有另一個改名正在進行，請關閉視窗後重新打開', 409)
    }

    await applyPlan(db, plan, auth.email)
    return NextResponse.json({ success: true })
  } catch {
    return bad('儲存失敗，請再試一次', 500)
  }
}
