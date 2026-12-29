'use client'

import type { ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'

/**
 * 讓 ConfirmDialog、圖片燈箱這類全螢幕遮罩能疊在已開啟的 Radix Dialog 上面。
 * 直接渲染的話會被底層 Dialog 判定為「外部」：點了沒反應，或整個料卡被關掉。
 */
export default function ModalLayer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <DialogPrimitive.Root open onOpenChange={open => { if (!open) onClose() }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content aria-describedby={undefined} className="relative z-[200] outline-none">
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
