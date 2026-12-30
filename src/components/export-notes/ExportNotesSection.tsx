'use client'

import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import RichContentView from '@/components/tracker/RichContentView'
import type { RichImage } from '@/components/tracker/richContentTypes'
import type { CardExportNote } from '@/types/exportNotes'

interface Props {
  loading: boolean
  loadError: string | null
  onRetry: () => void
  notes: CardExportNote[]
  current: CardExportNote | null
  onSelect: (country: string) => void
  canEdit: boolean
  /** 確認內容是最新的之前，按鈕先不能按 */
  editable: boolean
  onAdd: () => void
  onEdit: (note: CardExportNote) => void
  onDelete: (note: CardExportNote) => void
  deletePending: boolean
  deleteError: string | null
  onImageClick: (images: RichImage[], index: number) => void
}

const ACTION = 'inline-flex items-center gap-1 rounded-lg border border-[rgba(122,82,48,.25)] px-2.5 py-1.5 text-xs text-[#7a5230] hover:bg-[rgba(122,82,48,.06)] disabled:opacity-50 transition-colors'

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit' })

export default function ExportNotesSection({
  loading, loadError, onRetry, notes, current, onSelect, canEdit, editable, onAdd, onEdit, onDelete,
  deletePending, deleteError, onImageClick,
}: Props) {
  return (
    <section aria-label="出口須知" className="border-t border-[rgba(122,82,48,.12)] pt-3">
      <div className="flex items-center justify-between gap-2 mb-2">
        <p className="text-sm font-semibold text-[#5a3820]">出口須知</p>
        {canEdit && (
          <button type="button" onClick={onAdd} disabled={!editable} className={ACTION}>
            <Plus className="h-3.5 w-3.5" />新增國家
          </button>
        )}
      </div>

      {loading && (
        <p className="flex items-center gap-1.5 text-xs text-[#80623f]"><Loader2 className="h-3.5 w-3.5 animate-spin" />讀取中…</p>
      )}

      {loadError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-[#b5451b]">
          <span>{loadError}</span>
          <button type="button" onClick={onRetry} className={ACTION}>重試</button>
        </div>
      )}

      {!loading && !loadError && !current && (
        <p className="text-sm text-[#80623f]">尚未填寫，出貨前請先確認。</p>
      )}

      {current && (
        <>
          <div className="flex flex-wrap gap-1.5 mb-2.5">
            {notes.map(n => (
              <button
                key={n.country} type="button" onClick={() => onSelect(n.country)} aria-pressed={n.country === current.country}
                className={`max-w-full break-words rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                  n.country === current.country
                    ? 'border-[#7a5230] bg-[#7a5230] text-white'
                    : 'border-[rgba(122,82,48,.25)] text-[#6b4f38] hover:bg-[rgba(122,82,48,.06)]'
                }`}
              >
                {n.country}
              </button>
            ))}
          </div>
          {/* grid-cols-1＝minmax(0,1fr)：寬表格只在自己裡面捲動，不會把按鈕推出畫面 */}
          <div className="grid grid-cols-1">
            <RichContentView
              content={current.content}
              images={current.content_image_urls ?? []}
              table={current.content_table_data ?? null}
              onImageClick={onImageClick}
            />
          </div>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[#80623f]">
              {formatDate(current.updated_at)}{current.updated_by ? ` 由 ${current.updated_by.split('@')[0]} 更新` : ' 更新'}
            </p>
            {canEdit && (
              <div className="flex gap-1.5">
                <button type="button" onClick={() => onEdit(current)} disabled={deletePending || !editable} className={ACTION}>
                  <Pencil className="h-3 w-3" />修改
                </button>
                <button type="button" onClick={() => onDelete(current)} disabled={deletePending || !editable} className={ACTION}>
                  {deletePending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}刪除
                </button>
              </div>
            )}
          </div>
          {deleteError && <p role="alert" className="mt-1.5 text-xs text-[#b5451b]">{deleteError}</p>}
        </>
      )}
    </section>
  )
}
