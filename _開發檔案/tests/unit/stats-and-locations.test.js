// 使用統計、盤點倉別分批讀取：執行 node _開發檔案/tests/unit/stats-and-locations.test.js
// 加 --live 會用真正的程式對正式庫做唯讀比對（只讀不寫）
const fs = require('fs'), path = require('path'), assert = require('assert')
const root = process.cwd()
const ts = require(path.join(root, 'node_modules/typescript'))
const load = (file, deps) => {
  const mod = { exports: {} }
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: 1, target: 9 } }).outputText
  new Function('module', 'exports', 'require', js)(mod, mod.exports, id => { if (!(id in deps)) throw new Error('未提供 ' + id); return deps[id] })
  return mod.exports
}
const rar = load('src/lib/readAllRows.ts', {})
// 模擬資料庫：單次最多回 1000 筆；failOn 指定的表一律失敗；upsert 只記錄
function fakeDb(tables, { failOn } = {}) {
  const writes = []
  const from = name => {
    let a = 0, b = Infinity, order = null
    const q = {
      select: () => q, not: () => q, limit: () => q,
      order: k => { order = k; return q },
      range: (x, y) => { a = x; b = y; return q },
      maybeSingle: async () => ({ data: tables[name][0] ?? null, error: null }),
      upsert: async rows => { writes.push(...rows); return { error: null } },
      then: (ok, bad) => {
        const rows = [...(tables[name] ?? [])]
        if (order) rows.sort((x, y) => (x[order] < y[order] ? -1 : 1))
        return Promise.resolve(failOn === name ? { data: null, error: new Error('boom') } : { data: rows.slice(a, Math.min(b + 1, a + 1000)), error: null }).then(ok, bad)
      },
    }
    return q
  }
  return { from, writes }
}
const analytics = db => load('src/lib/analytics.ts', { '@supabase/supabase-js': { createClient: () => db }, '@/lib/readAllRows': rar })
const stocktake = (db, sheetRows = []) => load('src/lib/stocktake.ts', {
  '@/lib/googleDrive': { getSheetsClient: async () => ({ spreadsheets: {
    get: async () => ({ data: { sheets: [{ properties: { title: 'T' } }] } }),
    values: { batchGet: async () => ({ data: { valueRanges: [{ values: sheetRows }] } }) },
  } }) },
  '@/lib/departments': { getServiceClient: () => db }, '@/lib/inventory': { locKey: p => p.pid }, '@/lib/readAllRows': rar,
})
const id = i => String(i).padStart(6, '0')
;(async () => {
  const many = (n, f) => Array.from({ length: n }, (_, i) => ({ id: id(i), email: 'a@x', ...f }))
  const session = { started_at: '2026-01-01T00:00:00Z', last_ping_at: '2026-01-01T00:01:00Z' }
  const tables = { login_events: many(1500), usage_sessions: many(2464), usage_events: many(4200, { event_type: 'view' }), allowed_emails: [{ email: 'A@x' }] }
  tables.usage_sessions.forEach(r => Object.assign(r, session))
  const [row] = await analytics(fakeDb(tables)).getUsageAnalyticsSummary()
  assert.equal(row.loginCount, 1500); assert.equal(row.totalDurationSeconds, 2464 * 60); assert.equal(row.eventCounts.view, 4200)
  const heat = await analytics(fakeDb(tables)).getUsageDailyHeatmap()
  assert.equal(heat[0].totalMinutes, 2464)
  console.log('ok 統計超過 1000 筆全部算進去')
  for (const t of ['login_events', 'usage_sessions', 'usage_events', 'allowed_emails']) await assert.rejects(analytics(fakeDb(tables, { failOn: t })).getUsageAnalyticsSummary(), /boom/)
  await assert.rejects(analytics(fakeDb(tables, { failOn: 'usage_sessions' })).getUsageDailyHeatmap(), /boom/)
  console.log('ok 任一張統計表讀取失敗就回報錯誤')

  // 網站在匯出後改過（B），試算表還是舊值（A）→ 以網站為準，不可寫回
  const st = {
    stocktake_exports: [{ sheet_id: 's', created_at: '2026-01-01T00:00:00Z' }],
    stocktake_locations: Array.from({ length: 1500 }, (_, i) => ({ product_key: id(i), location: 'B', updated_at: '2026-02-01T00:00:00Z' })),
  }
  const sheet = st.stocktake_locations.map(r => [r.product_key, '品名', 'A'])
  const good = fakeDb(st)
  assert.equal((await stocktake(good).getLocations()).size, 1500)
  assert.equal(await stocktake(good, sheet).syncLocationsFromLastSheet(), 0); assert.equal(good.writes.length, 0)
  console.log('ok 倉別超過 1000 筆全部讀到，第 1001 筆後也不會被舊試算表蓋掉')
  const broken = fakeDb(st, { failOn: 'stocktake_locations' })
  await assert.rejects(stocktake(broken, sheet).syncLocationsFromLastSheet(), /boom/); assert.equal(broken.writes.length, 0)
  console.log('ok 倉別讀取失敗時丟出錯誤，沒有寫入任何資料')

  if (process.argv.includes('--live')) {
    for (const l of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m) process.env[m[1]] ??= m[2].replace(/^["']|["']$/g, '') }
    const real = require(path.join(root, 'node_modules/@supabase/supabase-js')).createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
    const got = {}
    const spy = { readAllRows: async f => { let t; const rows = await rar.readAllRows((a, b) => { const q = f(a, b); t = q.url.pathname.split('/').pop(); return q }); got[t] = rows.length; return rows } }
    const live = load('src/lib/analytics.ts', { '@supabase/supabase-js': { createClient: () => real }, '@/lib/readAllRows': spy })
    const count = async t => { const { count, error } = await real.from(t).select('*', { count: 'exact', head: true }); if (error) throw error; return count }
    const before = {}
    for (const t of ['login_events', 'usage_sessions', 'usage_events']) before[t] = await count(t)
    const t0 = Date.now()
    const [rows] = await Promise.all([live.getUsageAnalyticsSummary(), live.getUsageDailyHeatmap()])
    const ms = Date.now() - t0
    // 有人正在使用時筆數會增加，所以比對「讀取前後的總數之間」
    for (const t of Object.keys(before)) { const after = await count(t); assert(got[t] >= before[t] && got[t] <= after, `${t} ${before[t]}/${got[t]}/${after}`); console.log('ok 正式庫', t, `總數 ${before[t]}～${after}、讀到 ${got[t]}`) }
    assert.equal(rows.reduce((s, r) => s + Object.values(r.eventCounts).reduce((a, b) => a + b, 0), 0), got.usage_events)
    console.log('ok 功能使用次數加總與筆數一致，統計全部讀完', ms + 'ms')
    const n = await count('stocktake_locations'), locs = await stocktake(real).getLocations()
    assert.equal(locs.size, n); console.log('ok 正式庫 stocktake_locations', `總數 ${n}、讀到 ${locs.size}`)
  }
  console.log('passed')
})().catch(e => { console.error('FAIL', e); process.exit(1) })
