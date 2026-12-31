// GET /api/inventory/barcodes?key=<產品key>&warehouse=<倉，可省略＝全部有權限的倉>&offset=0&focus=<條碼>&sort=<欄位>&dir=asc|desc
//   條碼明細（需 view_inventory_barcodes）。一次 200 筆；focus＝搜尋到的那顆條碼，另外回傳它的完整資料（畫面上方卡片用）。
// GET /api/inventory/barcodes?q=<部分條碼>   主搜尋：料號品名找不到時改找條碼（最多 30 筆）
import { NextRequest, NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/departments'
import { getInventoryAccess, canSee, forbidden, tableMissing } from '@/lib/inventory'
import { TRANSIT_OPS, TRANSIT_OPS_MAYBE } from '@/lib/inventoryTransfers'

export const dynamic = 'force-dynamic'
const COLS = 'barcode, warehouse, region, category, name, product_id, car, crm_updated, op, who, unusable, note'
const PAGE = 200
const SORTABLE = ['barcode', 'warehouse', 'car', 'crm_updated', 'op', 'who', 'unusable', 'note']
const OFTEN_BLANK = ['car', 'note']   // 大多是空白的欄位：由小到大排時空白要放最後

/** 產品 key → 篩選欄位：料號，或「name:類型|名稱」（沒對到料號的品項） */
function keyFilter(key: string): Record<string, string> {
  if (!key.startsWith('name:')) return { product_id: key }
  const [type, ...rest] = key.slice(5).split('|')
  return { category: type, name: rest.join('|') }
}

export async function GET(req: NextRequest) {
  const access = await getInventoryAccess()
  if (!access || !access.permissions.includes('view_inventory_barcodes')) return forbidden()
  const db = getServiceClient()
  const sp = req.nextUrl.searchParams
  const allowed = access.warehouses ? Array.from(access.warehouses) : null

  const q = (sp.get('q') ?? '').trim()
  if (q) {
    if (q.length < 4) return NextResponse.json({ hits: [] })
    let query = db.from('inventory_current_items').select(COLS).ilike('barcode', `%${q.replace(/[%_]/g, '')}%`).limit(30)
    if (allowed) query = query.in('warehouse', allowed)
    const { data, error } = await query
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ hits: data ?? [] })
  }

  const key = sp.get('key') ?? ''
  if (!key) return NextResponse.json({ error: '缺少 key' }, { status: 400 })
  const wh = sp.get('warehouse')
  if (wh && !canSee(access, wh)) return forbidden()
  const offset = Math.max(0, Number(sp.get('offset') ?? 0) || 0)

  const kf = keyFilter(key)
  // 移交中的條碼不列在庫存明細（跟庫存數量的扣除同一個判定；它們在「移交出去」分頁）
  //   一定移交中的（TRANSIT_OPS）直接用操作排除；出貨平台轉移要接收倉表裡也有才算，那幾顆用條碼排除
  const quote = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`
  let tq = db.from('inventory_current_items').select('barcode').match(kf).in('op', TRANSIT_OPS_MAYBE)
  if (wh) tq = tq.eq('warehouse', wh)
  else if (allowed) tq = tq.in('warehouse', allowed)
  const { data: tRows, error: tErr } = await tq.limit(5000)
  if (tErr) return NextResponse.json({ error: tErr.message }, { status: 500 })
  const maybe = (tRows ?? []).map(r => r.barcode as string | null).filter((b): b is string => !!b)
  let maybeHit: string[] = []
  for (let i = 0; i < maybe.length; i += 200) {
    const { data: d, error: dErr } = await db.from('inventory_transfer_dest').select('barcode').in('barcode', maybe.slice(i, i + 200))
    if (dErr) { if (tableMissing(dErr.code)) break; return NextResponse.json({ error: dErr.message }, { status: 500 }) }
    maybeHit = maybeHit.concat((d ?? []).map(x => x.barcode as string))
  }

  const base = (head = false) => {
    let query = db.from('inventory_current_items').select(COLS, { count: 'exact', head }).match(kf)
      .or(`op.is.null,op.not.in.(${TRANSIT_OPS.map(quote).join(',')})`)
    if (maybeHit.length) query = query.not('barcode', 'in', `(${maybeHit.map(quote).join(',')})`)
    if (wh) query = query.eq('warehouse', wh)
    else if (allowed) query = query.in('warehouse', allowed)
    return query
  }
  const sort = SORTABLE.find(c => c === sp.get('sort'))
  const asc = sp.get('dir') !== 'desc'
  let data: unknown[] = [], count = 0
  if (sort && asc && OFTEN_BLANK.includes(sort)) {
    // 有填的排前面、空白的接在後面，兩段接起來分頁
    const blank = `${sort}.is.null,${sort}.eq.`
    const [f, b] = await Promise.all([base(true).neq(sort, ''), base(true).or(blank)])
    const cErr = f.error ?? b.error
    if (cErr) return NextResponse.json({ error: cErr.message }, { status: 500 })
    const filled = f.count ?? 0, end = offset + PAGE
    count = filled + (b.count ?? 0)
    const parts = await Promise.all([
      offset < filled ? base().neq(sort, '').order(sort).order('warehouse').order('barcode').range(offset, Math.min(end, filled) - 1) : null,
      end > filled && offset < count ? base().or(blank).order('warehouse').order('barcode').range(Math.max(0, offset - filled), end - filled - 1) : null,
    ])
    for (const r of parts) {
      if (r?.error) return NextResponse.json({ error: r.error.message }, { status: 500 })
      data = data.concat(r?.data ?? [])
    }
  } else {
    const query = sort ? base().order(sort, { ascending: asc }).order('warehouse').order('barcode') : base().order('warehouse').order('unusable').order('barcode')
    const r = await query.range(offset, offset + PAGE - 1)
    if (r.error) return NextResponse.json({ error: r.error.message }, { status: 500 })
    data = r.data ?? []; count = r.count ?? 0
  }

  let focusRow = null
  const focus = sp.get('focus')
  if (focus) {
    const { data: f } = await db.from('inventory_current_items').select(COLS).match({ ...kf, barcode: focus }).limit(1)
    if (f?.[0] && canSee(access, f[0].warehouse)) focusRow = f[0]
  }
  return NextResponse.json({ rows: data, total: count, offset, pageSize: PAGE, focusRow })
}
