import type { CardExportNote } from '@/types/exportNotes'

export interface CachedNotes { notes: CardExportNote[]; canEdit: boolean }

/**
 * 出口須知的暫存，讓開過的料卡馬上顯示。只放記憶體（重新整理就消失），不進 localStorage／swrCache。
 * 顯示後一定會再向伺服器確認；登入過期或權限被收回時呼叫 clearExportNotesCache 整個清掉。
 */
const cards = new Map<string, CachedNotes>()
/** 每張料卡的異動序號：讀取途中若有儲存或刪除，較早送出的讀取結果就不採用 */
const versions = new Map<string, number>()
let all: { byCard: Map<string, CardExportNote[]>; canEdit: boolean } | null = null
let preloading = false
/** 清空一次加一：清空前送出的讀取結果不採用 */
let generation = 0

export const exportNotesUrl = (equipmentId: string) => `/api/cards/${encodeURIComponent(equipmentId)}/export-notes`

export function getCachedNotes(url: string): CachedNotes | null {
  return cards.get(url) ?? (all ? { notes: all.byCard.get(url) ?? [], canEdit: all.canEdit } : null)
}

/** 讀取前呼叫；回傳的函式在結果回來時存入，結果已過時則不存並回傳 false */
export function beginCacheRead(url: string): (value: CachedNotes) => boolean {
  const startedGeneration = generation
  const startedVersion = versions.get(url) ?? 0
  return value => {
    if (startedGeneration !== generation || startedVersion !== (versions.get(url) ?? 0)) return false
    cards.set(url, value)
    return true
  }
}

/** 儲存或刪除成功後，直接更新暫存 */
export function updateCachedNotes(url: string, change: (notes: CardExportNote[]) => CardExportNote[]) {
  versions.set(url, (versions.get(url) ?? 0) + 1)
  const current = getCachedNotes(url)
  if (current) cards.set(url, { ...current, notes: change(current.notes) })
}

const listeners = new Set<(url: string) => void>()

/** 料卡關掉後刪除才完成時，通知重新打開的同一張料卡重讀 */
export function notifyNotesChanged(url: string) {
  listeners.forEach(listener => listener(url))
}

export function onNotesChanged(listener: (url: string) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function clearExportNotesCache() {
  generation++
  cards.clear()
  all = null
  preloading = false
}

/** 第一次開料卡時，在背景一次讀回全部；失敗就算了，仍會逐張讀，下次開料卡再試 */
export async function preloadExportNotes() {
  if (all || preloading) return
  preloading = true
  const started = generation
  try {
    const res = await fetch('/api/cards/export-notes', { cache: 'no-store' })
    const json = res.ok ? await res.json() : null
    if (started !== generation || !Array.isArray(json?.notes)) return
    const byCard = new Map<string, CardExportNote[]>()
    for (const { equipment_id, ...note } of json.notes as (CardExportNote & { equipment_id: string })[]) {
      const url = exportNotesUrl(equipment_id)
      byCard.set(url, [...(byCard.get(url) ?? []), note])
    }
    all = { byCard, canEdit: json.canEdit === true }
  } catch { /* 逐張讀取仍會顯示錯誤 */ } finally {
    if (started === generation) preloading = false
  }
}
