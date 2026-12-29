'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import ConfirmDialog from '@/components/ConfirmDialog'
import UpdateImageLightbox from '@/components/UpdateImageLightbox'
import type { RichImage } from '@/components/tracker/richContentTypes'
import { EXPORT_NOTES_EDIT_PERMISSION, EXPORT_NOTES_VIEW_PERMISSION, type CardExportNote } from '@/types/exportNotes'
import ExportNotesSection from './ExportNotesSection'
import ExportNoteEditorDialog from './ExportNoteEditorDialog'
import ModalLayer from './ModalLayer'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'forbidden' }
  | { status: 'ready'; notes: CardExportNote[]; canEdit: boolean }

interface Options {
  equipmentId: string
  open: boolean
  permissions: string[]
}

/**
 * 料卡細節的出口須知。資料只放在記憶體（不進 localStorage／swrCache），權限由 API 把關。
 * 料卡細節的手機版與桌機版是兩段同時存在的畫面，所以狀態統一放在這裡：
 * section 兩邊各放一份，dialogs 只放一份。
 */
export function useExportNotes({ equipmentId, open, permissions }: Options): { section: ReactNode; dialogs: ReactNode } {
  const enabled = open && (permissions.includes(EXPORT_NOTES_VIEW_PERMISSION) || permissions.includes(EXPORT_NOTES_EDIT_PERMISSION))
  const url = `/api/cards/${encodeURIComponent(equipmentId)}/export-notes`

  const [loaded, setLoaded] = useState<{ url: string; state: LoadState }>({ url, state: { status: 'loading' } })
  // 換料卡的當下，舊資料一律視為讀取中，不會閃過上一張的內容
  const state: LoadState = loaded.url === url ? loaded.state : { status: 'loading' }
  const setState = useCallback((next: LoadState | ((prev: LoadState) => LoadState)) => {
    setLoaded(prev => ({
      url,
      state: typeof next === 'function' ? next(prev.url === url ? prev.state : { status: 'loading' }) : next,
    }))
  }, [url])
  const [selected, setSelected] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ note: CardExportNote | null } | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const [lightbox, setLightbox] = useState<{ images: RichImage[]; index: number } | null>(null)
  // 每次讀取給一個序號，只採用最後一次的結果（快速換料卡時不會顯示上一張的內容）
  const requestRef = useRef(0)

  const load = useCallback(async () => {
    const request = ++requestRef.current
    setState({ status: 'loading' })
    let next: LoadState
    try {
      const res = await fetch(url, { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (res.ok && Array.isArray(json.notes)) next = { status: 'ready', notes: json.notes, canEdit: json.canEdit === true }
      else if (res.status === 403) next = { status: 'forbidden' }
      else next = { status: 'error', message: json.error ?? '讀取失敗' }
    } catch {
      next = { status: 'error', message: '讀取失敗，請檢查網路' }
    }
    if (request === requestRef.current) setState(next)
  }, [url, setState])

  useEffect(() => {
    const requests = requestRef
    setSelected(null)
    setEditing(null)
    setDeleting(null)
    setDeleteError(null)
    setLightbox(null)
    if (enabled) void load()
    return () => { requests.current++ }
  }, [enabled, load])

  if (!enabled || state.status === 'forbidden') return { section: null, dialogs: null }

  const notes = state.status === 'ready' ? state.notes : []
  const current = notes.find(n => n.country === selected) ?? notes[0] ?? null

  function handleSaved(note: CardExportNote) {
    if (state.status !== 'ready') void load()
    setState(prev => prev.status !== 'ready' ? prev : {
      ...prev,
      notes: prev.notes.some(n => n.country === note.country)
        ? prev.notes.map(n => n.country === note.country ? note : n)
        : [...prev.notes, note],
    })
    setSelected(note.country)
    setDeleteError(null)
    setEditing(null)
  }

  async function handleDelete() {
    if (!deleting || deletePending) return
    const country = deleting
    const request = requestRef.current
    setDeleting(null)
    setDeletePending(true)
    setDeleteError(null)
    let failure: string | null = null
    let denied = false
    try {
      const res = await fetch(url, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ country }),
      })
      denied = res.status === 401 || res.status === 403
      if (!res.ok) failure = (await res.json().catch(() => ({}))).error ?? '刪除失敗，請再試一次'
    } catch {
      failure = '刪除失敗，請檢查網路後再試一次'
    }
    setDeletePending(false)
    if (request !== requestRef.current) return
    // 登入過期或權限被收回：重新讀取，讓畫面不再留著內容
    if (denied) { void load(); return }
    if (failure) { setDeleteError(failure); return }
    setState(prev => prev.status !== 'ready' ? prev : { ...prev, notes: prev.notes.filter(n => n.country !== country) })
    setSelected(null)
  }

  return {
    section: (
      <ExportNotesSection
        loading={state.status === 'loading'}
        loadError={state.status === 'error' ? state.message : null}
        onRetry={() => void load()}
        notes={notes}
        current={current}
        onSelect={country => { setSelected(country); setDeleteError(null) }}
        canEdit={state.status === 'ready' && state.canEdit}
        onAdd={() => setEditing({ note: null })}
        onEdit={note => setEditing({ note })}
        onDelete={note => setDeleting(note.country)}
        deletePending={deletePending}
        deleteError={deleteError}
        onImageClick={(images, index) => setLightbox({ images, index })}
      />
    ),
    dialogs: (
      <>
        {editing && (
          <ExportNoteEditorDialog
            url={url}
            note={editing.note}
            existingCountries={notes.map(n => n.country)}
            onSaved={handleSaved}
            onDenied={() => void load()}
            onClose={() => setEditing(null)}
          />
        )}
        {lightbox && (
          <ModalLayer title="出口須知圖片" onClose={() => setLightbox(null)}>
            <UpdateImageLightbox
              images={lightbox.images}
              index={lightbox.index}
              onIndexChange={index => setLightbox(prev => prev && { ...prev, index })}
              onClose={() => setLightbox(null)}
            />
          </ModalLayer>
        )}
        {deleting && (
          <ModalLayer title="刪除出口須知" onClose={() => setDeleting(null)}>
            <ConfirmDialog
              open danger
              title={`刪除「${deleting}」的出口須知？`}
              message="文字、圖片和表格會一起刪除，無法還原。"
              confirmLabel="刪除"
              onConfirm={() => void handleDelete()}
              onCancel={() => setDeleting(null)}
            />
          </ModalLayer>
        )}
      </>
    ),
  }
}
