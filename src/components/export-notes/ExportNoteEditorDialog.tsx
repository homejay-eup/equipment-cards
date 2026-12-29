'use client'

import { useCallback, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import ConfirmDialog from '@/components/ConfirmDialog'
import RichContentEditor from '@/components/tracker/RichContentEditor'
import type { PendingImage, TableData } from '@/components/tracker/richContentTypes'
import { useUpdateAttachmentUpload } from '@/hooks/useUpdateAttachmentUpload'
import { dropBlankTable, EXPORT_COUNTRY_PRESETS, EXPORT_NOTE_IMAGE_FOLDER, MAX_COUNTRY_LENGTH, type CardExportNote } from '@/types/exportNotes'
import ModalLayer from './ModalLayer'

interface Props {
  url: string
  /** null＝新增 */
  note: CardExportNote | null
  existingCountries: string[]
  onSaved: (note: CardExportNote) => void
  /** 登入過期或權限被收回 */
  onDenied: () => void
  onClose: () => void
}

export default function ExportNoteEditorDialog({ url, note, existingCountries, onSaved, onDenied, onClose }: Props) {
  const [country, setCountry] = useState(note?.country ?? '')
  const [content, setContent] = useState(note?.content ?? '')
  const [images, setImages] = useState<PendingImage[]>(() =>
    (note?.content_image_urls ?? []).map(i => ({ tempId: i.public_id, uploading: false, ...i })))
  const [table, setTable] = useState<TableData | null>(note?.content_table_data ?? null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const { upload } = useUpdateAttachmentUpload('/api/cards/export-notes-signature')

  // 簽名只給檔名，Cloudinary 會把資料夾接在前面；存完整編號，之後才刪得掉
  const uploadImage = useCallback(async (file: File) => {
    const result = await upload(file)
    return result && { ...result, public_id: `${EXPORT_NOTE_IMAGE_FOLDER}/${result.public_id}` }
  }, [upload])

  const snapshot = JSON.stringify([country, content, images.map(i => i.public_id ?? i.tempId), table])
  const [initial] = useState(snapshot)
  const presets = EXPORT_COUNTRY_PRESETS.filter(c => !existingCountries.includes(c))

  function requestClose() {
    if (savingRef.current) return
    if (snapshot !== initial) setConfirmDiscard(true)
    else onClose()
  }

  async function save() {
    if (savingRef.current) return
    const name = country.trim()
    const readyImages = images.flatMap(i => i.public_id && i.url ? [{ public_id: i.public_id, url: i.url }] : [])
    const filledTable = dropBlankTable(table)
    if (!name) { setError('請選擇或輸入國家'); return }
    if (!note && existingCountries.includes(name)) { setError(`「${name}」已經有出口須知，請改用「修改」`); return }
    if (images.some(i => i.uploading)) { setError('圖片還在上傳，請稍候'); return }
    if (readyImages.length !== images.length) { setError('有圖片上傳失敗，請先移除再儲存'); return }
    if (!content.trim() && readyImages.length === 0 && !filledTable?.rows.length) { setError('請填寫內容（文字、圖片、表格至少一項）'); return }

    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(url, {
        method: note ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ country: name, content, content_image_urls: readyImages, content_table_data: filledTable }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.status === 401 || res.status === 403) onDenied()
      if (!res.ok || !json.note) throw new Error(json.error ?? '儲存失敗，請再試一次')
      onSaved(json.note)
    } catch (e) {
      setError(e instanceof TypeError ? '儲存失敗，請檢查網路後再試一次' : (e as Error).message)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog open onOpenChange={open => { if (!open) requestClose() }}>
        <DialogContent aria-describedby={undefined} className="grid-cols-1 w-[calc(100%-1.5rem)] max-w-lg max-h-[90vh] overflow-y-auto rounded-xl bg-[#fff9f4] p-5">
          <DialogTitle className="pr-10 text-base font-bold text-[#5a3820]">
            {note ? `修改「${note.country}」的出口須知` : '新增出口須知'}
          </DialogTitle>
          {!note && (
            <div>
              <label htmlFor="export-note-country" className="mb-1 block text-sm text-[#6b4f38]">國家</label>
              <input
                id="export-note-country" value={country} onChange={e => setCountry(e.target.value)}
                maxLength={MAX_COUNTRY_LENGTH} disabled={saving} placeholder="選下面的國家，或直接輸入" autoComplete="off"
                className="w-full rounded-lg border border-[#e8ddd0] bg-[#faf6f0] px-3 py-2 text-sm text-[#2c1e12] placeholder:text-[#a08060] focus:border-[#c49a72] focus:outline-none focus:ring-2 focus:ring-[#c49a72] disabled:opacity-50"
              />
              {presets.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {presets.map(c => (
                    <button
                      key={c} type="button" onClick={() => setCountry(c)} disabled={saving} aria-pressed={country.trim() === c}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${country.trim() === c
                        ? 'border-[#7a5230] bg-[#7a5230] text-white'
                        : 'border-[rgba(122,82,48,.25)] text-[#6b4f38] hover:bg-[rgba(122,82,48,.06)]'}`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div>
            <p className="mb-1 text-sm text-[#6b4f38]">內容</p>
            <RichContentEditor
              content={content} onContentChange={setContent}
              images={images} onImagesChange={setImages}
              table={table} onTableChange={setTable}
              uploadImage={uploadImage} rows={8} disabled={saving} onSubmitShortcut={() => void save()}
              placeholder={'例：\n・電池要另外包裝\n・出貨前確認認證文件'}
            />
            <p className="mt-1.5 text-xs text-[#80623f]">可直接貼上圖片或 Excel 表格。拿到圖片網址的人不用登入也能打開，機密文件請不要貼圖。</p>
          </div>
          {error && <p role="alert" className="text-sm text-[#b5451b]">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={requestClose} disabled={saving} className="rounded-lg border border-[rgba(122,82,48,.25)] px-4 py-2 text-sm text-[#6b4f38] hover:bg-[rgba(122,82,48,.06)] disabled:opacity-50">取消</button>
            <button type="button" onClick={() => void save()} disabled={saving} className="flex items-center gap-1.5 rounded-lg bg-[#7a5230] px-4 py-2 text-sm text-white hover:bg-[#9c6b42] disabled:opacity-60">
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{saving ? '儲存中' : '儲存'}
            </button>
          </div>
        </DialogContent>
      </Dialog>
      {confirmDiscard && (
        <ModalLayer title="放棄修改" onClose={() => setConfirmDiscard(false)}>
          <ConfirmDialog
            open title="要放棄還沒儲存的內容嗎？" confirmLabel="放棄" cancelLabel="繼續編輯"
            onConfirm={onClose} onCancel={() => setConfirmDiscard(false)}
          />
        </ModalLayer>
      )}
    </>
  )
}
