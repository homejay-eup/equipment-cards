// 用記憶體假資料庫跑出口須知 API 的真實程式（不連任何外部服務）
// 執行：node _開發檔案/tests/unit/export-notes-route.test.js
const fs = require('fs'), path = require('path'), assert = require('assert')
const ts = require(path.join(process.cwd(), 'node_modules/typescript'))
process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = 'demo'
process.env.CLOUDINARY_API_SECRET = 's'
let db, perms, email, failOn, destroyed, signed
const FOLDER = 'equipment-cards/export-notes'
const img = n => ({ public_id: `${FOLDER}/${n}`, url: `https://res.cloudinary.com/demo/image/upload/v1/${FOLDER}/${n}.jpg` })
function reset() {
  db = {
    equipment_cards: [{ equipment_id: 'A', status: '現役', detail_photos: [] }, { equipment_id: 'B', status: '停產', detail_photos: [] }],
    card_export_notes: [
      { equipment_id: 'A', country: '越南', content: '舊', content_image_urls: [img('1'), img('2')], content_table_data: null, updated_by: 'x@x' },
      { equipment_id: 'A', country: '泰國', content: '泰', content_image_urls: [], content_table_data: null },
      { equipment_id: 'B', country: '越南', content: '停產內容', content_image_urls: [], content_table_data: null },
    ],
  }
  perms = ['read_all_cards', 'edit_export_notes']; email = 't@x'; failOn = null; destroyed = []; signed = null
}
function from(table) {
  let op = 'select', payload, one = false; const filters = []
  let range = null
  const q = {
    select() { return q }, order() { return q }, range(a, b) { range = [a, b]; return q },
    eq(k, v) { filters.push(k === 'equipment_cards.status' ? r => db.equipment_cards.find(c => c.equipment_id === r.equipment_id)?.status === v : r => r[k] === v); return q },
    single() { one = true; return q }, maybeSingle() { one = true; return q },
    insert(p) { op = 'insert'; payload = p; return q }, update(p) { op = 'update'; payload = p; return q }, delete() { op = 'delete'; return q },
    then(res, rej) {
      if (failOn === `${table}:${op}`) return Promise.resolve({ data: null, error: { message: 'boom' } }).then(res, rej)
      let rows = db[table].filter(r => filters.every(f => f(r)))
      if (range) rows = rows.slice(range[0], range[1] + 1)
      if (op === 'insert') {
        if (db[table].some(r => r.equipment_id === payload.equipment_id && r.country === payload.country))
          return Promise.resolve({ data: null, error: { code: '23505' } }).then(res, rej)
        db[table].push(structuredClone(payload)); rows = [payload]
      }
      if (op === 'update') rows.forEach(r => Object.assign(r, payload))
      if (op === 'delete') {
        db[table] = db[table].filter(r => !rows.includes(r))
        if (table === 'equipment_cards') db.card_export_notes = db.card_export_notes.filter(n => !rows.some(r => r.equipment_id === n.equipment_id))
      }
      return Promise.resolve({ data: structuredClone(one ? rows[0] ?? null : rows), error: null }).then(res, rej)
    },
  }
  return q
}
const cloudinary = { config() {}, uploader: { destroy: async id => { destroyed.push(id) } }, utils: { api_sign_request: p => { signed = p; return 'sig' } } }
const mocks = {
  crypto: require('crypto'),
  'next/server': { NextResponse: { json: (body, init) => ({ status: init?.status ?? 200, body }) } },
  '@supabase/supabase-js': { createClient: () => ({ from }) },
  cloudinary: { v2: cloudinary },
  '@/lib/admin': { getUserRoleWithPermissions: async () => ({ permissions: perms }), requireAdmin: async () => perms.includes('manage_users') },
  '@/lib/supabase-server': { createSupabaseServerClient: () => ({ auth: { getUser: async () => ({ data: { user: email ? { email } : null } }) } }) },
  '@/lib/settings': { getSettings: async () => ({ statuses: ['現役', '停產'] }) },
}
const cache = {}
function load(name) {
  if (mocks[name]) return mocks[name]
  if (cache[name]) return cache[name].exports
  const mod = cache[name] = { exports: {} }
  const js = ts.transpileModule(fs.readFileSync(name.replace('@/', 'src/') + '.ts', 'utf8'), { compilerOptions: { module: 1, target: 9 } }).outputText
  new Function('require', 'module', 'exports', js)(load, mod, mod.exports)
  return mod.exports
}
const api = load('@/app/api/cards/[id]/export-notes/route')
const list = load('@/app/api/cards/export-notes/route')
const sign = load('@/app/api/cards/export-notes-signature/route')
const card = load('@/app/api/cards/[id]/route')
const call = (m, body, id = 'A') => api[m]({ json: async () => body }, { params: { id } })
const find = c => db.card_export_notes.find(n => n.equipment_id === 'A' && n.country === c)
const good = { country: '印尼', content: '內容' }
let n = 0
async function t(name, fn) { reset(); await fn(); n++; console.log('ok', name) }
const realError = console.error
;(async () => {
  await t('未登入：全部 401', async () => { email = null; for (const m of ['GET', 'POST', 'PATCH', 'DELETE']) assert.equal((await call(m, good)).status, 401); assert.equal((await sign.POST()).status, 401) })
  await t('沒權限：403 且不透露內容、資料不變', async () => {
    perms = ['read_all_cards', 'create_delete_cards', 'manage_users']; const before = JSON.stringify(db)
    for (const m of ['GET', 'POST', 'PATCH', 'DELETE']) { const r = await call(m, { country: '越南', content: 'x' }); assert.equal(r.status, 403); assert.deepEqual(Object.keys(r.body), ['error']) }
    assert.equal((await sign.POST()).status, 403); assert.equal(JSON.stringify(db), before) })
  await t('只有可看：能讀不能改', async () => {
    perms = ['read_all_cards', 'view_export_notes']; const r = await call('GET'); assert.equal(r.status, 200); assert.equal(r.body.canEdit, false); assert.equal(r.body.notes.length, 2)
    const before = JSON.stringify(db); for (const m of ['POST', 'PATCH', 'DELETE']) assert.equal((await call(m, { country: '越南', content: 'x' })).status, 403)
    assert.equal((await sign.POST()).status, 403); assert.equal(JSON.stringify(db), before) })
  await t('只有可編輯：也能讀', async () => { const r = await call('GET'); assert.equal(r.status, 200); assert.equal(r.body.canEdit, true) })
  await t('只看現役：非現役料卡讀寫都 404', async () => {
    perms = ['read_active_only', 'edit_export_notes']; assert.equal((await call('GET')).status, 200)
    for (const m of ['GET', 'POST', 'PATCH', 'DELETE']) assert.equal((await call(m, { country: '越南', content: 'x' }, 'B')).status, 404)
    assert.equal(db.card_export_notes.find(x => x.equipment_id === 'B').content, '停產內容') })
  await t('料卡不存在 404', async () => assert.equal((await call('GET', null, 'Z')).status, 404))
  await t('新增：記錄操作者、重送不會多一筆', async () => {
    const r = await call('POST', { ...good, country: ' 印尼 ', updated_by: 'fake@x' }); assert.equal(r.status, 200); assert.equal(find('印尼').updated_by, 't@x')
    assert.equal((await call('POST', good)).status, 409); assert.equal(db.card_export_notes.filter(x => x.country === '印尼').length, 1) })
  for (const [name, body] of [
    ['國家空白', { country: '  ', content: 'x' }], ['國家太長', { country: 'x'.repeat(31), content: 'x' }], ['內容空白', { country: '印尼', content: '  ' }],
    ['沒有內容', null], ['整張空白的表格', { country: '印尼', content_table_data: { rows: [['', ' '], ['', '']], hasHeader: false } }], ['別的功能的圖片', { country: '印尼', content_image_urls: [{ public_id: 'equipment-cards/main', url: 'https://res.cloudinary.com/demo/image/upload/equipment-cards/main.jpg' }] }],
    ['圖片編號與網址不符', { country: '印尼', content_image_urls: [{ public_id: `${FOLDER}/9`, url: img('1').url }] }],
  ]) await t('擋下：' + name, async () => { const before = JSON.stringify(db); assert.equal((await call('POST', body)).status, 400); assert.equal(JSON.stringify(db), before) })
  await t('修改：只清掉被移除的圖片，其他國家不變', async () => {
    const r = await call('PATCH', { country: '越南', content: '新', content_image_urls: [img('2')] }); assert.equal(r.status, 200)
    assert.equal(find('越南').content, '新'); assert.equal(find('泰國').content, '泰'); assert.deepEqual(destroyed, [`${FOLDER}/1`]) })
  await t('修改已被刪除的：404', async () => assert.equal((await call('PATCH', good)).status, 404))
  await t('刪除：只刪該國並清圖', async () => { assert.equal((await call('DELETE', { country: '越南' })).status, 200); assert.ok(!find('越南')); assert.ok(find('泰國')); assert.equal(destroyed.length, 2) })
  await t('一次讀全部：未登入 401、沒權限 403 且不透露內容', async () => {
    email = null; assert.equal((await list.GET()).status, 401)
    email = 't@x'; perms = ['read_all_cards', 'manage_users']; const r = await list.GET(); assert.equal(r.status, 403); assert.deepEqual(Object.keys(r.body), ['error']) })
  await t('一次讀全部：只看現役的角色拿不到非現役料卡', async () => {
    perms = ['view_export_notes']; const r = await list.GET(); assert.equal(r.body.canEdit, false); assert.deepEqual(r.body.notes.map(x => x.equipment_id), ['A', 'A'])
    perms = ['read_all_cards', 'edit_export_notes']; const all = await list.GET(); assert.equal(all.body.canEdit, true); assert.equal(all.body.notes.length, 3) })
  await t('一次讀全部：超過 1000 筆不會漏', async () => {
    db.card_export_notes = Array.from({ length: 2000 }, (_, i) => ({ equipment_id: 'A', country: `c${i}` })); assert.equal((await list.GET()).body.notes.length, 2000) })
  await t('圖片簽名：檔名不重複帶資料夾', async () => { const r = await sign.POST(); assert.equal(r.status, 200); assert.equal(signed.folder, FOLDER); assert.ok(!signed.public_id.includes('/')) })
  console.error = () => {}
  for (const [m, step] of [['LIST', 'card_export_notes:select'], ['GET', 'card_export_notes:select'], ['POST', 'card_export_notes:insert'], ['PATCH', 'card_export_notes:update'], ['DELETE', 'card_export_notes:delete'], ['GET', 'equipment_cards:select']])
    await t(`資料庫失敗回 500、不動圖片：${m} ${step}`, async () => { failOn = step; assert.equal((await (m === 'LIST' ? list.GET() : call(m, { country: m === 'POST' ? '印尼' : '越南', content: 'x' }))).status, 500); assert.deepEqual(destroyed, []) })
  await t('刪除料卡：出口須知圖片一起清', async () => { perms = ['manage_users']; assert.equal((await card.DELETE({}, { params: { id: 'A' } })).status, 200); assert.equal(destroyed.length, 2) })
  await t('刪除料卡失敗：不清出口須知圖片', async () => { perms = ['manage_users']; failOn = 'equipment_cards:delete'; assert.equal((await card.DELETE({}, { params: { id: 'A' } })).status, 500); assert.deepEqual(destroyed, []) })
  await t('資料表還沒建：仍可刪除料卡', async () => { perms = ['manage_users']; failOn = 'card_export_notes:select'; assert.equal((await card.DELETE({}, { params: { id: 'A' } })).status, 200) })
  console.error = realError
  console.log('passed', n)
})().catch(e => { console.error = realError; console.error('FAIL', e); process.exit(1) })
