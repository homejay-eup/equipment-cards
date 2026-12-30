// 分批讀取工具：執行 node _開發檔案/tests/unit/read-all-rows.test.js
// 加 --live 會再對正式庫做唯讀比對（只讀不寫）
const fs = require('fs'), path = require('path'), assert = require('assert')
const root = process.cwd()
const ts = require(path.join(root, 'node_modules/typescript'))
const mod = { exports: {} }
new Function('module', 'exports', ts.transpileModule(fs.readFileSync('src/lib/readAllRows.ts', 'utf8'), { compilerOptions: { module: 1, target: 9 } }).outputText)(mod, mod.exports)
const { readAllRows } = mod.exports
;(async () => {
  for (const total of [0, 1, 991, 999, 1000, 1001, 1999, 2000, 2001, 4500]) {
    const all = Array.from({ length: total }, (_, i) => i)
    // 模擬資料庫：不管要多少，單次最多回 1000 筆
    const rows = await readAllRows(async (a, b) => ({ data: all.slice(a, Math.min(b + 1, a + 1000)), error: null }))
    assert.deepEqual(rows, all); console.log('ok', total, '筆')
  }
  await assert.rejects(readAllRows(async a => a ? { data: null, error: new Error('boom') } : { data: Array(1000).fill(0), error: null }), /boom/)
  console.log('ok 第二頁失敗時丟出錯誤，不回傳半套資料')
  if (process.argv.includes('--live')) {
    for (const l of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m) process.env[m[1]] ??= m[2].replace(/^["']|["']$/g, '') }
    const db = require(path.join(root, 'node_modules/@supabase/supabase-js')).createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
    for (const [table, key] of [['equipment_cards', 'equipment_id'], ['usage_sessions', 'id']]) {
      const { count } = await db.from(table).select(key, { count: 'exact', head: true })
      const t = Date.now()
      const rows = await readAllRows((a, b) => db.from(table).select('*').order(key).range(a, b))
      const ms = Date.now() - t
      const t1 = Date.now(); const { data: once } = await db.from(table).select('*').order(key); const onceMs = Date.now() - t1
      assert.equal(new Set(rows.map(r => r[key])).size, count); assert.equal(rows.length, count)
      assert.deepEqual(rows.slice(0, once.length).map(r => r[key]), once.map(r => r[key]))
      console.log('ok 正式庫', table, `總數 ${count}、分批讀到 ${rows.length}（${ms}ms）、原本一次讀 ${once.length}（${onceMs}ms）`)
    }
  }
  console.log('passed')
})().catch(e => { console.error('FAIL', e); process.exit(1) })
