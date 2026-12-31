'use client'
// 設備明細表的可排序欄位標題：點一下排序、再點一下反過來
import { ChevronDown, ChevronUp } from 'lucide-react'

export interface ColSort<K extends string> { k: K; dir: 1 | -1 }
/** 點欄位標題後的新排序；first＝第一次點這欄時的方向 */
export const nextSort = <K extends string>(cur: ColSort<K> | null, k: K, first: 1 | -1 = 1): ColSort<K> =>
  cur?.k === k ? { k, dir: cur.dir === 1 ? -1 : 1 } : { k, dir: first }

export default function SortTh<K extends string>({ k, label, sort, onSort, first = 1, className = '' }: {
  k: K; label: string; sort: ColSort<K> | null; onSort: (s: ColSort<K>) => void; first?: 1 | -1; className?: string
}) {
  const on = sort?.k === k
  return (
    <th className={`whitespace-nowrap font-medium ${className}`} aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" title={`依${label}排序`} onClick={() => onSort(nextSort(sort, k, first))}
        className={`inline-flex items-center gap-0.5 hover:text-[#7a5230] ${on ? 'font-semibold text-[#2c1e12]' : ''}`}>
        {label}{on ? (sort.dir === 1 ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />) : null}
      </button>
    </th>
  )
}
