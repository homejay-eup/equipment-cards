// 庫存條碼明細的欄位排序：執行 node _開發檔案/tests/unit/inventory-sort.test.js
// 加 --live 會用真正的 API 程式對正式庫唯讀驗證（只讀不寫）
const fs = require('fs'), path = require('path'), assert = require('assert')
const root = process.cwd()
const ts = require(path.join(root, 'node_modules/typescript'))
const load = (file, deps) => {
  const mod = { exports: {} }
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: 1, target: 9 } }).outputText
  new Function('module', 'exports', 'require', js)(mod, mod.exports, id => { if (!(id in deps)) throw new Error('未提供 ' + id); return deps[id] })
  return mod.exports
}
const { sortTransferItems: sortT, DEFAULT_TRANSFER_SORT } = load('src/lib/transferSort.ts', {})
const DAYS = { d1: 1, d5: 5, d9: 9 }
const days = at => DAYS[at] ?? 0
const items = [
  { barcode: '3', to: null, who: 'Jenny', at: 'd1' }, { barcode: '1', to: '北區', who: 'Amy', at: 'd9' },
  { barcode: '2', to: '北區', who: 'Jenny', at: 'd5' }, { barcode: '4', to: '中區', who: null, at: 'd5' },
]
const order = (s, f) => sortT(items, s, days, f).map(i => i.barcode).join('')
assert.equal(order(DEFAULT_TRANSFER_SORT), '1243')
assert.equal(order({ k: 'days', dir: 1 }), '3241')
assert.equal(order({ k: 'barcode', dir: 1 }), '1234'); assert.equal(order({ k: 'barcode', dir: -1 }), '4321')
assert.equal(order({ k: 'who', dir: 1 }), '1234'); assert.equal(order({ k: 'who', dir: -1 }), '2314')   // 同一人：等最久在前；空白最後
assert.equal(order({ k: 'to', dir: 1 }).at(-1), '3'); assert.equal(order({ k: 'to', dir: -1 }).at(-1), '3')
assert.equal(order({ k: 'barcode', dir: 1 }, '4'), '4123')
assert.equal(items.map(i => i.barcode).join(''), '3124')
console.log('ok 移交／持有過久明細排序：升降冪、同值、空白最後、搜尋到的固定第一')

if (process.argv.includes('--live')) (async () => {
  for (const l of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m) process.env[m[1]] ??= m[2].replace(/^["']|["']$/g, '') }
  const db = require(path.join(root, 'node_modules/@supabase/supabase-js')).createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  const route = load('src/app/api/inventory/barcodes/route.ts', {
    'next/server': { NextResponse: { json: (b, o) => ({ status: o?.status ?? 200, b }) } },
    '@/lib/departments': { getServiceClient: () => db },
    '@/lib/inventory': { getInventoryAccess: async () => ({ permissions: ['view_inventory_barcodes'], warehouses: null }), canSee: () => true, forbidden: () => ({ status: 403 }), tableMissing: () => false },
    '@/lib/inventoryTransfers': { TRANSIT_OPS: ['CRM_配件移交', 'CRM_車機移交', 'APP_寄出'], TRANSIT_OPS_MAYBE: ['CRM_出貨平台轉移'] },
  })
  const get = async qs => { const r = await route.GET({ nextUrl: new URL('http://x/?' + qs) }); assert.equal(r.status, 200, JSON.stringify(r.b)); return r.b }
  // 找一個有 300～1000 筆、車代有填有空的料號
  const { data: s, error } = await db.from('inventory_current_items').select('product_id').neq('car', '').not('product_id', 'is', null).limit(1000)
  if (error) throw error
  let key, def
  for (const k of new Set(s.map(r => r.product_id))) { const d = await get(`key=${k}`); if (d.total > 300 && d.total <= 1000) { key = k; def = d; break } }
  assert(key, '找不到適合的料號')
  await Promise.all(['barcode', 'warehouse', 'car', 'crm_updated', 'op', 'who', 'unusable', 'note'].flatMap(k => ['asc', 'desc'].map(async dir => {
    const pages = await Promise.all(Array.from({ length: Math.ceil(def.total / 200) + 1 }, (_, i) => i * 200).filter(o => o < def.total).map(o => get(`key=${key}&sort=${k}&dir=${dir}&offset=${o}`)))
    const rows = pages.flatMap(p => p.rows)
    assert.equal(pages[0].total, def.total); assert.equal(rows.length, def.total)
    assert.equal(new Set(rows.map(r => r.warehouse + r.barcode)).size, def.total, `${k} ${dir} 分頁有重複或漏掉`)
    const v = rows.map(r => r[k])
    if (['car', 'note'].includes(k)) { const i = v.findIndex(x => !x); assert(i < 0 || v.slice(i).every(x => !x), `${k} ${dir} 空白沒排最後`) }
    if (['crm_updated', 'unusable'].includes(k)) for (let i = 1; i < v.length; i++) assert(dir === 'asc' ? v[i - 1] <= v[i] : v[i - 1] >= v[i], `${k} ${dir}`)
  })))
  const bad = await get(`key=${key}&sort=hack&dir=asc`); assert.deepEqual(bad.rows, def.rows)
  console.log(`ok 正式庫 8 欄 × 升降冪：${def.total} 筆跨頁不漏不重、空白最後；不認得的欄位照預設`)
})().catch(e => { console.error('FAIL', e); process.exit(1) })
