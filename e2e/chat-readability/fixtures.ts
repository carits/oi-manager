import type { ChatStickerPack } from '../../apps/web/src/features/chat/ui/StickerPicker'
// 80 个布局项复用用户提供的首张真实资源，不冒充完整素材清单。
export const packs: ChatStickerPack[] = [{
  id: 1, key: 'carits-fox', name: 'Carits 小狐', version: 2,
  stickers: Array.from({ length: 80 }, (_, index) => ({
    id: index + 1, label: `你好 ${String(index + 1).padStart(2, '0')}`,
    assetUrl: '/fox-001.webp', posterUrl: '/fox-001.webp', width: 512, height: 512, animated: true,
  })),
}]
