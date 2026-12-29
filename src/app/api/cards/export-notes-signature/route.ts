import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { v2 as cloudinary } from 'cloudinary'
import { authorizeExportNotes } from '@/lib/exportNotes'
import { EXPORT_NOTE_IMAGE_FOLDER } from '@/types/exportNotes'

// 出口須知貼圖用的 Cloudinary 簽名（流程比照 maintenance/rules/content-signature）。需要編輯權限。
// public_id 只回檔名：Cloudinary 會自己把 folder 接在前面，兩邊都帶會變成重複兩層、之後刪不掉。
// 檔名用不可猜的 UUID：圖片網址本身不需登入就能打開。
export async function POST() {
  try {
    const auth = await authorizeExportNotes('edit')
    if (!auth.ok) return auth.response
    const folder = EXPORT_NOTE_IMAGE_FOLDER
    const timestamp = Math.floor(Date.now() / 1000)
    const public_id = randomUUID()
    const signature = cloudinary.utils.api_sign_request(
      { folder, public_id, timestamp }, process.env.CLOUDINARY_API_SECRET!,
    )
    return NextResponse.json({
      signature, timestamp, public_id, folder,
      api_key: process.env.CLOUDINARY_API_KEY,
      cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
    })
  } catch (e) {
    console.error('[export-notes-signature] error', e)
    return NextResponse.json({ error: '圖片上傳準備失敗' }, { status: 500 })
  }
}
