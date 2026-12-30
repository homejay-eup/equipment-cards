'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import ConfirmDialog from '@/components/ConfirmDialog'
import UpdateImageLightbox from '@/components/UpdateImageLightbox'
import type { RichImage } from '@/components/tracker/richContentTypes'
import { EXPORT_NOTES_EDIT_PERMISSION, EXPORT_NOTES_VIEW_PERMISSION, type CardExportNote } from '@/types/exportNotes'
import ExportNotesSection from './ExportNotesSection'
import ExportNoteEditorDialog from './ExportNoteEditorDialog'
import ModalLayer from './ModalLayer'
import {
  beginCacheRead, clearExportNotesCache, exportNotesUrl, getCachedNotes, notifyNotesChanged, onNotesChanged, preloadExportNotes, updateCachedNotes,
} from './exportNotesCache'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'forbidden' }
  /** confirmed＝已向伺服器確認是最新；先顯示暫存時為 false，確認前不能修改，以免蓋掉別人剛存的內容 */
  | { status: 'ready'; notes: CardExportNote[]; canEdit: boolean; confirmed: boolean; refreshError: string | null }

/** 有暫存就先顯示暫存，沒有才顯示讀取中 */
function initialState(url: string): LoadState {
  const cached = getCachedNotes(url)
  return cached ? { status: 'ready', ...cached, confirmed: false, refreshError: null } : { status: 'loading' }
}

interface Options {
  equipmentId: string
  open: boolean
  permissions: string[]
}

/**
 * 料卡細節的出口須知。開過的先顯示暫存（只在記憶體，見 exportNotesCache）再背景確認，權限由 API 把關。
 * 料卡細節的手機版與桌機版是兩段同時存在的畫面，所以狀態統一放在這裡：
 * section 兩邊各放一份，dialogs 只放一份。
 */
export function useExportNotes({ equipmentId, open, permissions }: Options): { section: ReactNode; dialogs: ReactNode } {
  const enabled = open && (permissions.includes(EXPORT_NOTES_VIEW_PERMISSION) || permissions.includes(EXPORT_NOTES_EDIT_PERMISSION))
  const url = exportNotesUrl(equipmentId)

  const [loaded, setLoaded] = useState<{ url: string; state: LoadState }>(() => ({ url, state: initialState(url) }))
  // 換料卡的當下只看這張料卡自己的暫存，不會閃過上一張的內容
  const state: LoadState = loaded.url === url ? loaded.state : initialState(url)
  const setState = useCallback((next: LoadState | ((prev: LoadState) => LoadState)) => {
    setLoaded(prev => ({
      url,
      state: typeof next === 'function' ? next(prev.url === url ? prev.state : initialState(url)) : next,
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
    setState(initialState(url))
    const store = beginCacheRead(url)
    let next: LoadState
    try {
      const res = await fetch(url, { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (res.ok && Array.isArray(json.notes)) {
        const value = { notes: json.notes as CardExportNote[], canEdit: json.canEdit === true }
        store(value)
        next = { status: 'ready', ...value, confirmed: true, refreshError: null }
      } else {
        // 登入過期、權限被收回、料卡看不到了：暫存一起清掉，不留內容
        if ([401, 403, 404].includes(res.status)) clearExportNotesCache()
        next = res.status === 403 ? { status: 'forbidden' } : { status: 'error', message: json.error ?? '讀取失敗' }
      }
    } catch {
      next = { status: 'error', message: '讀取失敗，請檢查網路' }
    }
    if (request !== requestRef.current) return
    const cached = next.status === 'error' ? getCachedNotes(url) : null
    setState(cached && next.status === 'error'
      ? { status: 'ready', ...cached, confirmed: false, refreshError: '目前顯示的是先前讀到的內容，無法確認是否最新' }
      : next)
  }, [url, setState])

  useEffect(() => {
    const requests = requestRef
    setSelected(null)
    setEditing(null)
    setDeleting(null)
    setDeleteError(null)
    setLightbox(null)
    if (enabled) {
      void load()
      void preloadExportNotes()
    }
    return () => { requests.current++ }
  }, [enabled, load])

  useEffect(() => enabled ? onNotesChanged(changed => { if (changed === url) void load() }) : undefined, [enabled, load, url])

  if (!enabled || state.status === 'forbidden') return { section: null, dialogs: null }

  const notes = state.status === 'ready' ? state.notes : []
  const current = notes.find(n => n.country === selected) ?? notes[0] ?? null

  function handleSaved(note: CardExportNote) {
    const apply = (list: CardExportNote[]) => list.some(n => n.country === note.country)
      ? list.map(n => n.country === note.country ? note : n)
      : [...list, note]
    updateCachedNotes(url, apply)
    if (state.status !== 'ready') void load()
    setState(prev => prev.status !== 'ready' ? prev : { ...prev, notes: apply(prev.notes) })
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
    const apply = (list: CardExportNote[]) => list.filter(n => n.country !== country)
    // 料卡已經關掉也要更新暫存，否則下次打開會先閃過剛刪掉的內容
    if (denied) clearExportNotesCache()
    else if (!failure) updateCachedNotes(url, apply)
    if (request !== requestRef.current) { notifyNotesChanged(url); return }
    // 登入過期或權限被收回：重新讀取，讓畫面不再留著內容
    if (denied) { void load(); return }
    if (failure) { setDeleteError(failure); return }
    setState(prev => prev.status !== 'ready' ? prev : { ...prev, notes: apply(prev.notes) })
    setSelected(null)
  }

  return {
    section: (
      <ExportNotesSection
        loading={state.status === 'loading'}
        loadError={state.status === 'error' ? state.message : state.status === 'ready' ? state.refreshError : null}
        onRetry={() => void load()}
        notes={notes}
        current={current}
        onSelect={country => { setSelected(country); setDeleteError(null) }}
        canEdit={state.status === 'ready' && state.canEdit}
        editable={state.status === 'ready' && state.confirmed}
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
            onDenied={() => { clearExportNotesCache(); void load() }}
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
