// 用記憶體假資料庫跑 /api/home-tags 的真實程式（不連任何外部服務）
const fs = require('fs'), path = require('path'), assert = require('assert')
const root = process.cwd()
const ts = require(path.join(root, 'node_modules/typescript'))
let db, perms, failOn
function reset() {
  db = {
    app_settings: [{ key: 'categories', value: ['線材', '配件', '工具'] }],
    equipment_cards: [ { equipment_id: '1', category: '線材', vendor: '長輝' }, { equipment_id: '2', category: '配件', vendor: '冠祺鴻' }, { equipment_id: '3', category: '舊虛線', vendor: null } ],
    category_subfilter_tags: [ { category: '線材', tag: 'A' }, { category: '線材', tag: 'B' }, { category: '線', tag: 'A' } ],
  }
  perms = ['edit_card_category', 'read_vendor']; failOn = null
}
function from(table) {
  let op = 'select', payload, filters = [], range
  const q = {
    select() { return q }, order() { return q }, range(a, b) { range = [a, b]; return q },
    eq(k, v) { filters.push(r => r[k] === v); return q }, in(k, v) { filters.push(r => v.includes(r[k])); return q },
    update(p) { op = 'update'; payload = p; return q }, delete() { op = 'delete'; return q }, insert(p) { op = 'insert'; payload = p; return q }, upsert(p) { op = 'upsert'; payload = p; return q },
    then(res, rej) {
      if (failOn === `${table}:${op}`) return Promise.resolve({ error: { message: 'boom' } }).then(res, rej)
      const match = db[table].filter(r => filters.every(f => f(r)))
      let data = null
      if (op === 'select') data = structuredClone(range ? match.slice(range[0], range[1] + 1) : match)
      if (op === 'update') match.forEach(r => Object.assign(r, payload))
      if (op === 'delete') db[table] = db[table].filter(r => !match.includes(r))
      if (op === 'insert') { if (db[table].some(r => r.key === payload.key)) return Promise.resolve({ error: { message: 'dup' } }).then(res, rej); db[table].push(structuredClone(payload)) }
      if (op === 'upsert') { const i = db[table].findIndex(r => r.key === payload.key); const row = structuredClone(payload); i < 0 ? db[table].push(row) : db[table][i] = row }
      return Promise.resolve({ data, error: null }).then(res, rej)
    },
  }
  return q
}
const mocks = {
  'next/server': { NextResponse: { json: (body, init) => ({ status: init?.status ?? 200, body }) } },
  '@supabase/supabase-js': { createClient: () => ({ from }) },
  '@/lib/admin': { getUserRoleWithPermissions: async () => ({ permissions: perms }) },
  '@/lib/supabase-server': { createSupabaseServerClient: () => ({ auth: { getUser: async () => ({ data: { user: { email: 't@x' } } }) } }) },
  '@/types/equipment': { DEFAULT_SETTINGS: { categories: ['主機'], vendorTags: ['長輝', '冠祺鴻'] } },
}
const js = ts.transpileModule(fs.readFileSync('src/app/api/home-tags/route.ts', 'utf8'), { compilerOptions: { module: 1, target: 9 } }).outputText
const mod = { exports: {} }
new Function('require', 'module', 'exports', js)(n => mocks[n], mod, mod.exports)
const { GET, PATCH } = mod.exports
const patch = body => PATCH({ json: async () => body })
const base = ['線材', '配件', '工具']
const rename = (from_, to, cats, extra) => ({ categories: cats, baseCategories: base, renames: [{ from: from_, to }], ...extra })
const snap = () => JSON.stringify(db)
let n = 0
async function t(name, fn) { reset(); await fn(); n++; console.log('ok', name) }
;(async () => {
  await t('沒權限 403', async () => { perms = []; assert.equal((await GET()).status, 403); assert.equal((await patch({})).status, 403) })
  await t('GET 張數與預設廠商', async () => { const r = (await GET()).body; assert.equal(r.categoryCounts['線材'], 1); assert.deepEqual(r.vendorTags, ['長輝', '冠祺鴻']) })
  await t('無看廠商：看不到也改不了', async () => { perms = ['edit_card_category']; const r = (await GET()).body; assert.deepEqual(r.vendorCounts, {}); assert.equal((await patch({ categories: base, baseCategories: base, renames: [], vendorTags: [], baseVendorTags: [] })).status, 403) })
  await t('改名：料卡、次級標籤、清單一起改', async () => {
    const r = await patch(rename('線材', '線', ['線', '配件', '工具'])); assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(db.equipment_cards[0].category, '線'); assert.equal(db.equipment_cards[0].updated_by, 't@x'); assert.deepEqual(db.equipment_cards[0].updated_fields, ['分類']); assert.equal(db.equipment_cards[1].category, '配件')
    assert.deepEqual(db.category_subfilter_tags.map(x => x.category + x.tag).sort(), ['線A', '線B'])
    assert.deepEqual(db.app_settings.map(x => x.key), ['categories']) })
  for (const [name, body, code] of [
    ['改成現有分類', rename('線材', '配件', ['配件', '工具']), 400],
    ['改成虛線分類', rename('線材', '舊虛線', ['舊虛線', '配件', '工具']), 400],
    ['含斜線', rename('線材', 'a/b', ['a/b', '配件', '工具']), 400],
    ['保留字', { categories: [...base, '全部'], baseCategories: base, renames: [] }, 400],
    ['空白', { categories: [...base, '  '], baseCategories: base, renames: [] }, 400],
    ['清單被別人改過', { categories: base, baseCategories: ['舊'], renames: [] }, 409],
    ['改名又保留舊名', rename('線材', '線', ['線', '線材', '配件']), 400],
  ]) await t('擋下：' + name, async () => { const before = snap(); const r = await patch(body); assert.equal(r.status, code, JSON.stringify(r.body)); assert.equal(snap(), before) })
  for (const step of ['equipment_cards:update', 'category_subfilter_tags:update', 'app_settings:delete']) await t('失敗後可補完：' + step, async () => {
    failOn = step; assert.equal((await patch(rename('線材', '線', ['線', '配件', '工具']))).status, 500)
    failOn = null; assert.equal((await GET()).body.pendingRenames.length, 1)
    assert.equal((await patch({ categories: base, baseCategories: base, renames: [] })).status, 409)
    assert.equal((await patch({ resume: true })).status, 200)
    assert.equal(db.equipment_cards[0].category, '線'); assert.deepEqual((await GET()).body.pendingRenames, []); assert.deepEqual((await GET()).body.categories, ['線', '配件', '工具']) })
  await t('補完時保留期間的清單變更', async () => {
    failOn = 'equipment_cards:update'; await patch(rename('線材', '線', ['線', '配件', '工具'])); failOn = null
    db.app_settings.find(r => r.key === 'categories').value = ['工具', '線材', '新增的']
    assert.equal((await patch({ resume: true })).status, 200)
    assert.deepEqual((await GET()).body.categories, ['工具', '線', '新增的']) })
  await t('讀取失敗回 500、不用預設值', async () => { failOn = 'app_settings:select'; assert.equal((await GET()).status, 500); assert.equal((await patch({ categories: ['x'], baseCategories: ['主機'], renames: [] })).status, 500) })
  console.log('passed', n)
})().catch(e => { console.error('FAIL', e.message); process.exit(1) })
