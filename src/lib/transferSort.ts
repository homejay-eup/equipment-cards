// 移交出去／待接收／持有過久的條碼明細排序（純函式，單元測試 inventory-sort.test.js）
import type { TransferItem } from '@/components/inventory/types'

export type TransferSortKey = 'barcode' | 'from' | 'to' | 'op' | 'who' | 'at' | 'days'
export interface TransferSort { k: TransferSortKey; dir: 1 | -1 }
/** 預設：等最久（放最久）的在前 */
export const DEFAULT_TRANSFER_SORT: TransferSort = { k: 'days', dir: -1 }

/** 空白一律排最後；同值時等最久的在前；focus（搜尋到的那顆）固定第一 */
export function sortTransferItems(list: TransferItem[], sort: TransferSort, daysOf: (at: string | null) => number, focus?: string): TransferItem[] {
  const val = (i: TransferItem) => (sort.k === 'days' ? '' : i[sort.k] ?? '')
  return [...list].sort((a, b) => {
    if (focus && (a.barcode === focus) !== (b.barcode === focus)) return a.barcode === focus ? -1 : 1
    const older = daysOf(b.at) - daysOf(a.at)
    if (sort.k === 'days') return sort.dir === -1 ? older : -older
    const x = val(a), y = val(b)
    if (!x !== !y) return x ? -1 : 1
    return x.localeCompare(y, 'zh-Hant') * sort.dir || older
  })
}
