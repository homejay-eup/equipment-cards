'use client'

import { useState, useEffect, useRef } from 'react'
import { X, Plus, Pencil, Check, ArrowUp, ArrowDown, GripVertical, Loader2 } from 'lucide-react'
import ConfirmDialog from '@/components/ConfirmDialog'
import ThemedSelect from '@/components/maintenance/ThemedSelect'

interface Props {
  onClose: () => void
}

interface Loaded {
  categories: string[]
  categoryCounts: Record<string, number>
  canEditVendors: boolean
  vendorTags: string[]
  vendorCounts: Record<string, number>
  pendingRenames: { from: string; to: string }[]
}

// origin：開啟視窗時的原名稱；新增的分類為 null。用來分辨「改名」和「刪掉再新增」
interface Row { key: string; name: string; origin: string | null }

const RESERVED = ['全部', '未分類']
const sameList = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b)

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

const toRows = (categories: string[]): Row[] => categories.map(c => ({ key: c, name: c, origin: c }))

// 進首頁時先在背景抓好，開視窗直接顯示上次的內容；開啟後仍會再抓一次最新的
let cached: Loaded | null = null
let inflight: Promise<Loaded> | null = null

export function loadHomeTags(): Promise<Loaded> {
  inflight ??= (async () => {
    const res = await fetch('/api/home-tags', { cache: 'no-store' })
    const json = await res.json()
    if (!res.ok) {
      if (res.status === 403) cached = null
      throw new Error(json.error ?? '讀取失敗')
    }
    cached = json as Loaded
    return cached
  })().finally(() => { inflight = null })
  return inflight
}

export default function HomeTagsManagerDialog({ onClose }: Props) {
  const [data,      setData]      = useState<Loaded | null>(() => cached)
  const [rows,      setRows]      = useState<Row[]>(() => toRows(cached?.categories ?? []))
  const [vendors,   setVendors]   = useState<string[]>(() => cached?.vendorTags ?? [])
  const [input,     setInput]     = useState('')
  const [editing,   setEditing]   = useState<{ key: string; value: string } | null>(null)
  const [error,     setError]     = useState<string | null>(null)
  const [saving,    setSaving]    = useState(false)
  const [confirm,   setConfirm]   = useState<string | null>(null)
  const savingRef = useRef(false)
  const newKeyRef = useRef(0)
  const touchedRef = useRef(false)   // 使用者已經動手改了，就不能用新資料蓋掉畫面

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const loaded = await loadHomeTags()
        if (cancelled) return
        if (touchedRef.current) {
          // 只更新張數；原清單保持開窗時的版本，儲存時伺服器會比對
          setData(prev => prev && {
            ...prev,
            categoryCounts: loaded.categoryCounts,
            vendorCounts: loaded.vendorCounts,
            pendingRenames: loaded.pendingRenames,
          })
          return
        }
        setData(loaded)
        setRows(toRows(loaded.categories))
        setVendors(loaded.vendorTags)
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : '讀取失敗，請關閉後再試一次')
      }
    })()
    return () => { cancelled = true }
  }, [])

  function nameError(name: string, ignoreKey?: string): string | null {
    if (!name) return '名稱不可空白'
    if (RESERVED.includes(name)) return `「${name}」是系統保留名稱`
    if (/[,/]/.test(name)) return '名稱不可包含逗號或斜線'
    if (rows.some(r => r.key !== ignoreKey && r.name === name)) return `「${name}」已經在清單裡`
    return null
  }

  function addCategory() {
    const name = input.trim()
    if (!name) return
    // 把剛刪掉的分類加回來：視為原本那一筆，不算新增
    const restored = data?.categories.includes(name) && !rows.some(r => r.origin === name)
    const problem = nameError(name)
    if (problem) { setError(problem); return }
    newKeyRef.current += 1
    setRows(prev => [...prev, { key: `new-${newKeyRef.current}`, name, origin: restored ? name : null }])
    setInput('')
    setError(null)
  }

  function commitRename() {
    if (!editing || !data) return
    const row = rows.find(r => r.key === editing.key)
    const name = editing.value.trim()
    if (!row || name === row.name) { setEditing(null); return }
    let problem = nameError(name, row.key)
    if (!problem && row.origin && name !== row.origin &&
        (data.categories.includes(name) || data.categoryCounts[name])) {
      problem = `「${name}」已經在使用中，不能改成這個名稱`
    }
    if (problem) { setError(problem); return }
    setRows(prev => prev.map(r => r.key === row.key ? { ...r, name } : r))
    setEditing(null)
    setError(null)
  }

  const names   = rows.map(r => r.name)
  const renames = rows
    .filter(r => r.origin !== null && r.origin !== r.name)
    .map(r => ({ from: r.origin as string, to: r.name }))
  const removed = (data?.categories ?? []).filter(c => !rows.some(r => r.origin === c))
  const categoriesDirty = !!data && !sameList(names, data.categories)
  const vendorsDirty    = !!data && !sameList(vendors, data.vendorTags)
  const dirty = categoriesDirty || vendorsDirty
  touchedRef.current = dirty || !!editing || !!input

  async function send(body: unknown) {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/home-tags', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(body),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        setError(json.error ?? '儲存失敗，請再試一次')
        savingRef.current = false
        setSaving(false)
        return
      }
      // 重新載入讓料卡與標籤都是最新的；網址上的舊分類篩選要拿掉
      const url = new URL(window.location.href)
      url.searchParams.delete('cat')
      window.location.replace(url.toString())
    } catch {
      setError('儲存失敗，請再試一次')
      savingRef.current = false
      setSaving(false)
    }
  }

  function save() {
    if (!data) return
    void send({
      categories: names,
      baseCategories: data.categories,
      renames,
      ...(vendorsDirty ? { vendorTags: vendors, baseVendorTags: data.vendorTags } : {}),
    })
  }

  // 改名、或刪掉還有料卡的分類，先讓使用者確認
  function handleSaveClick() {
    if (!data || editing || input.trim()) return
    const lines = [
      ...renames.map(r => `「${r.from}」改成「${r.to}」：${data.categoryCounts[r.from] ?? 0} 張料卡會一起改，更新時間與更新人也會變成這次`),
      ...removed
        .filter(c => data.categoryCounts[c])
        .map(c => `刪除「${c}」：${data.categoryCounts[c]} 張料卡資料不變，首頁改用虛線標籤顯示`),
    ]
    if (lines.length > 0) setConfirm(lines.join('\n'))
    else save()
  }

  const iconBtn = 'p-1 text-[#a08060] hover:text-[#7a5230] disabled:opacity-30 transition-colors flex-shrink-0'
  const inputCls = 'w-full text-sm border border-[rgba(122,82,48,.2)] rounded-md px-2 py-1.5 bg-[#faf6f0] text-[#2c1e12] focus:outline-none focus:ring-1 focus:ring-[#c49a72]'

  return (
    <>
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 px-3">
        <div role="dialog" aria-modal="true" aria-label="管理標籤"
          className="bg-[#fff9f4] rounded-2xl border border-[rgba(122,82,48,.18)] shadow-[0_20px_60px_rgba(0,0,0,.22)] w-full max-w-md max-h-[85vh] flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[rgba(122,82,48,.12)]">
            <h3 className="text-base font-semibold text-[#2c1e12]">管理標籤</h3>
            <button type="button" onClick={onClose} disabled={saving} aria-label="關閉" className={iconBtn}>
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
            {!data && !error && (
              <p className="flex items-center gap-2 text-sm text-[#a08060]"><Loader2 className="h-4 w-4 animate-spin" />讀取中…</p>
            )}

            {data && data.pendingRenames.length > 0 && (
              <div className="rounded-lg border border-[rgba(181,69,27,.35)] bg-[rgba(181,69,27,.06)] p-3 space-y-2">
                <p className="text-sm text-[#b5451b]">
                  上次的改名沒有完成：{data.pendingRenames.map(r => `${r.from} → ${r.to}`).join('、')}
                </p>
                <button type="button" onClick={() => void send({ resume: true })} disabled={saving}
                  className="text-sm font-semibold bg-[#7a5230] text-white rounded-md px-3 py-1.5 disabled:opacity-40">
                  補完改名
                </button>
              </div>
            )}

            {data && data.pendingRenames.length === 0 && (
              <>
                <section className="space-y-2">
                  <p className="text-xs font-semibold text-[#7a5230]">分類標籤</p>
                  <ul className="space-y-1">
                    {rows.map((row, idx) => (
                      <li key={row.key}
                        onDragOver={e => e.preventDefault()}
                        onDrop={e => {
                          const from = Number(e.dataTransfer.getData('text/category'))
                          if (e.dataTransfer.types.includes('text/category')) setRows(prev => move(prev, from, idx))
                        }}
                        className="flex items-center gap-1 rounded-lg border border-[rgba(122,82,48,.12)] bg-white px-2 py-1">
                        <span draggable={!editing}
                          onDragStart={e => e.dataTransfer.setData('text/category', String(idx))}
                          className="cursor-grab text-[#d4bda0] flex-shrink-0">
                          <GripVertical className="h-4 w-4" />
                        </span>
                        {editing?.key === row.key ? (
                          <>
                            <input autoFocus value={editing.value}
                              onChange={e => setEditing({ key: row.key, value: e.target.value })}
                              onKeyDown={e => {
                                if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); commitRename() }
                                if (e.key === 'Escape') { setEditing(null); setError(null) }
                              }}
                              className="flex-1 min-w-0 text-sm border border-[#c49a72] rounded px-1.5 py-0.5 bg-[#faf6f0] text-[#2c1e12] focus:outline-none" />
                            <button type="button" onClick={commitRename} title="完成改名" className={iconBtn}><Check className="h-4 w-4" /></button>
                            <button type="button" onClick={() => { setEditing(null); setError(null) }} title="取消改名" className={iconBtn}><X className="h-4 w-4" /></button>
                          </>
                        ) : (
                          <>
                            <span className="flex-1 min-w-0 truncate text-sm text-[#2c1e12]">
                              {row.name}
                              <span className="ml-1.5 text-xs text-[#a08060]">
                                {row.origin ? `${data.categoryCounts[row.origin] ?? 0} 張` : '新增'}
                                {row.origin && row.origin !== row.name && `（原：${row.origin}）`}
                              </span>
                            </span>
                            <button type="button" onClick={() => setRows(prev => move(prev, idx, idx - 1))} disabled={idx === 0} title="上移" className={iconBtn}><ArrowUp className="h-4 w-4" /></button>
                            <button type="button" onClick={() => setRows(prev => move(prev, idx, idx + 1))} disabled={idx === rows.length - 1} title="下移" className={iconBtn}><ArrowDown className="h-4 w-4" /></button>
                            <button type="button" onClick={() => { setEditing({ key: row.key, value: row.name }); setError(null) }} title="改名" className={iconBtn}><Pencil className="h-4 w-4" /></button>
                            <button type="button" onClick={() => setRows(prev => prev.filter(r => r.key !== row.key))} title="刪除" className={`${iconBtn} hover:!text-[#b5451b]`}><X className="h-4 w-4" /></button>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                  <div className="flex gap-1">
                    <input value={input} onChange={e => setInput(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addCategory() } }}
                      placeholder="新增分類…" className={`${inputCls} flex-1 min-w-0`} />
                    <button type="button" onClick={addCategory} disabled={!input.trim()} title="加入清單"
                      className="p-2 rounded-md bg-[rgba(122,82,48,.07)] hover:bg-[rgba(122,82,48,.14)] disabled:opacity-40 flex-shrink-0">
                      <Plus className="h-4 w-4 text-[#6b4f38]" />
                    </button>
                  </div>
                </section>

                {data.canEditVendors && (
                  <section className="space-y-2 border-t border-[rgba(122,82,48,.12)] pt-3">
                    <p className="text-xs font-semibold text-[#7a5230]">廠商標籤（只影響首頁顯示，不改料卡）</p>
                    <ul className="space-y-1">
                      {vendors.map((vendor, idx) => (
                        <li key={vendor}
                          onDragOver={e => e.preventDefault()}
                          onDrop={e => {
                            const from = Number(e.dataTransfer.getData('text/vendor'))
                            if (e.dataTransfer.types.includes('text/vendor')) setVendors(prev => move(prev, from, idx))
                          }}
                          className="flex items-center gap-1 rounded-lg border border-[rgba(122,82,48,.12)] bg-white px-2 py-1">
                          <span draggable
                            onDragStart={e => e.dataTransfer.setData('text/vendor', String(idx))}
                            className="cursor-grab text-[#d4bda0] flex-shrink-0">
                            <GripVertical className="h-4 w-4" />
                          </span>
                          <span className="flex-1 min-w-0 truncate text-sm text-[#2c1e12]">
                            {vendor}
                            <span className="ml-1.5 text-xs text-[#a08060]">{data.vendorCounts[vendor] ?? 0} 張</span>
                          </span>
                          <button type="button" onClick={() => setVendors(prev => move(prev, idx, idx - 1))} disabled={idx === 0} title="上移" className={iconBtn}><ArrowUp className="h-4 w-4" /></button>
                          <button type="button" onClick={() => setVendors(prev => move(prev, idx, idx + 1))} disabled={idx === vendors.length - 1} title="下移" className={iconBtn}><ArrowDown className="h-4 w-4" /></button>
                          <button type="button" onClick={() => setVendors(prev => prev.filter(v => v !== vendor))} title="移除" className={`${iconBtn} hover:!text-[#b5451b]`}><X className="h-4 w-4" /></button>
                        </li>
                      ))}
                    </ul>
                    {/* 清單往下展開，視窗內容可能捲不到，打開後自動捲到看得見 */}
                    <div className="flex" onClick={e => {
                      const wrap = e.currentTarget
                      requestAnimationFrame(() => wrap.querySelector('[role="listbox"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
                    }}>
                      <ThemedSelect
                        value=""
                        ariaLabel="加入廠商標籤"
                        placeholder="＋ 從料卡現有廠商挑一個加入…"
                        options={Object.entries(data.vendorCounts)
                          .filter(([v]) => !vendors.includes(v))
                          .sort((a, b) => b[1] - a[1])
                          .map(([v, n]) => ({ value: v, label: `${v}（${n} 張）` }))}
                        onChange={v => setVendors(prev => prev.includes(v) ? prev : [...prev, v])}
                      />
                    </div>
                  </section>
                )}
              </>
            )}
          </div>

          {error && <p className="px-4 pb-2 text-sm text-[#b5451b]">{error}</p>}
          {!!input.trim() && <p className="px-4 pb-2 text-xs text-[#a08060]">新分類還沒加入清單，請先按「＋」（或清空欄位）再儲存</p>}

          <div className="flex gap-2 px-4 py-3 border-t border-[rgba(122,82,48,.12)]">
            <button type="button" onClick={onClose} disabled={saving}
              className="flex-1 text-sm text-[#a08060] hover:text-[#6b4f38] py-2 rounded-md hover:bg-[rgba(122,82,48,.05)] disabled:opacity-40">
              取消
            </button>
            <button type="button" onClick={handleSaveClick} disabled={saving || !dirty || !!editing || !!input.trim()}
              className="flex-1 flex items-center justify-center gap-1 text-sm font-semibold bg-[#7a5230] text-white rounded-md py-2 hover:bg-[#9c6b42] disabled:opacity-40">
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              儲存
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirm !== null}
        title="確定要儲存這些變更？"
        detail={confirm ?? undefined}
        confirmLabel="確定儲存"
        onConfirm={() => { setConfirm(null); save() }}
        onCancel={() => setConfirm(null)}
      />
    </>
  )
}
