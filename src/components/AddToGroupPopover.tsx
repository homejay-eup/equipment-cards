'use client'

import { forwardRef, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, Folder, Search, X } from 'lucide-react'
import type { UserGroup } from '@/types/equipment'

const RECENT_KEY = 'add_to_group_recent'
const RECENT_MAX = 5
const GAP = 6
const MARGIN = 8
const MAX_WIDTH = 400
const MAX_HEIGHT = 480

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch { return [] }
}

/** 記下剛加入過的組合，下次開選單時排在前面（只存在這台瀏覽器） */
export function rememberRecentGroups(ids: string[]) {
  if (ids.length === 0) return
  try {
    const next = [...ids, ...readRecent().filter(id => !ids.includes(id))].slice(0, RECENT_MAX)
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch { /* ignore */ }
}

const normalize = (s: string) => s.normalize('NFKC').toLowerCase()

interface Props {
  cardName: string
  rect: DOMRect
  groups: UserGroup[]
  selectedIds: Set<string>
  onToggle: (groupId: string) => void
  onCancel: () => void
  onConfirm: () => void
}

/** 料卡「加入組合」選單：可搜尋、名稱完整換行；已加入與最近使用的組合排在前面 */
const AddToGroupPopover = forwardRef<HTMLDivElement, Props>(function AddToGroupPopover(
  { cardName, rect, groups, selectedIds, onToggle, onCancel, onConfirm }, ref,
) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  // 開啟後固定高度，搜尋結果變少時搜尋框才不會跟著跳動
  const [height, setHeight] = useState<number | undefined>(undefined)

  // 開啟當下決定排序，勾選過程中項目不移動
  const [initial] = useState(() => ({ joined: new Set(selectedIds), recent: readRecent() }))

  const [position] = useState(() => {
    const width = Math.min(MAX_WIDTH, window.innerWidth - MARGIN * 2)
    const left = Math.max(MARGIN, Math.min(rect.left, window.innerWidth - width - MARGIN))
    const above = rect.top - GAP - MARGIN
    const below = window.innerHeight - rect.bottom - GAP - MARGIN
    const placeAbove = above >= MAX_HEIGHT || above >= below
    return {
      width,
      left,
      maxHeight: Math.min(MAX_HEIGHT, window.innerHeight - MARGIN * 2, placeAbove ? above : below),
      ...(placeAbove ? { bottom: Math.max(MARGIN, window.innerHeight - rect.top + GAP) } : { top: Math.max(MARGIN, rect.bottom + GAP) }),
    }
  })

  useLayoutEffect(() => {
    setHeight(panelRef.current?.offsetHeight)
    // 觸控裝置不自動聚焦，避免一打開就跳出鍵盤
    if (window.matchMedia('(pointer: fine)').matches) inputRef.current?.focus({ preventScroll: true })
  }, [])

  const words = normalize(query).split(/\s+/).filter(Boolean)
  const isSearching = words.length > 0

  const sections = useMemo(() => {
    const joined = groups.filter(g => initial.joined.has(g.id))
    const recent = initial.recent
      .map(id => groups.find(g => g.id === id))
      .filter((g): g is UserGroup => !!g && !initial.joined.has(g.id))
    const shown = new Set([...joined, ...recent].map(g => g.id))
    return [
      { label: '已加入', items: joined },
      { label: '最近使用', items: recent },
      { label: '其他組合', items: groups.filter(g => !shown.has(g.id)) },
    ].filter(s => s.items.length > 0)
  }, [groups, initial])

  const visible = isSearching
    ? [{
        label: '搜尋結果',
        items: sections.flatMap(s => s.items).filter(g => {
          const name = normalize(g.name)
          return words.every(w => name.includes(w))
        }),
      }]
    : sections

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="加入組合"
      style={{ position: 'fixed', zIndex: 9999, ...position }}
      onKeyDown={e => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
        e.stopPropagation()
        if (query) setQuery('')
        else onCancel()
      }}
    >
      <div
        ref={panelRef}
        style={{ height, maxHeight: position.maxHeight }}
        className="flex flex-col bg-[#fff9f4] border border-[rgba(122,82,48,.2)] rounded-xl shadow-xl overflow-hidden"
      >
        <div className="flex-shrink-0 px-3 pt-2.5 pb-2 border-b border-[rgba(122,82,48,.08)] space-y-2">
          <p className="text-xs text-[#a08060] truncate" title={cardName}>
            <span className="font-semibold">加入組合</span>・{cardName}
          </p>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#a08060] pointer-events-none" />
            <input
              ref={inputRef}
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="搜尋組合，可用空格隔開多個字"
              aria-label="搜尋組合"
              className="w-full h-9 pl-8 pr-8 text-sm text-[#4a3422] placeholder:text-[#b89f86] bg-white border border-[#e8ddd0] rounded-lg focus:outline-none focus:border-[#7a5230]"
            />
            {query && (
              <button
                type="button"
                onClick={() => { setQuery(''); inputRef.current?.focus() }}
                aria-label="清除搜尋"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-[#a08060] hover:text-[#7a5230]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-1">
          {visible.map(section => (
            <div key={section.label} role="group" aria-label={section.label}>
              <p className="px-3 pt-2 pb-1 text-[11px] font-semibold text-[#a08060]">
                {section.label}（{section.items.length}）
              </p>
              {section.items.map(group => {
                const checked = selectedIds.has(group.id)
                return (
                  <button
                    key={group.id}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() => onToggle(group.id)}
                    className="w-full text-left px-3 py-2 flex items-start gap-2 transition-colors hover:bg-[rgba(122,82,48,.06)] focus-visible:outline-none focus-visible:bg-[rgba(122,82,48,.1)]"
                  >
                    <span className={`flex-shrink-0 mt-[3px] w-3.5 h-3.5 rounded border flex items-center justify-center transition-colors ${
                      checked ? 'bg-[#7a5230] border-[#7a5230]' : 'border-[#d0b898]'
                    }`}>
                      {checked && <Check className="h-2.5 w-2.5 text-white" />}
                    </span>
                    <Folder className="h-3.5 w-3.5 mt-[3px] flex-shrink-0 text-[#c49a72]" />
                    <span className="flex-1 min-w-0 break-words text-sm leading-5 text-[#4a3422]">{group.name}</span>
                  </button>
                )
              })}
            </div>
          ))}
          {isSearching && visible[0].items.length === 0 && (
            <p className="px-3 py-3 text-xs text-[#a08060]">找不到符合的組合，換個字試試</p>
          )}
        </div>

        <div className="flex-shrink-0 px-3 py-2 border-t border-[rgba(122,82,48,.08)] flex items-center gap-2">
          <span className="flex-1 text-xs text-[#a08060]">已勾選 {selectedIds.size} 個</span>
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 text-xs text-[#a08060] hover:text-[#7a5230] transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-3 py-1.5 text-xs bg-[#7a5230] text-white rounded-lg hover:bg-[#9c6b42] transition-colors"
          >
            確定
          </button>
        </div>
      </div>
    </div>
  )
})

export default AddToGroupPopover
