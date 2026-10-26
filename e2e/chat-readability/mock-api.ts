import type { ChatConversationPage, ChatMessagePage, ChatPrivacy, ChatUnread, ChatFriend, ChatFriendRequest, ChatBlock } from '@oi-manager/contracts'
import { packs } from './fixtures'
async function read<T>(route: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/__harness/api/${route}`, { signal })
  if (!response.ok) throw new Error('隔离夹具请求失败')
  return response.json() as Promise<T>
}
export const listChatConversations = (query: { scope?: string; cursor?: string | null }) => read<ChatConversationPage>(`conversations?scope=${query.scope || ''}`)
export const listChatMessages = (id: number, options: { pageSize?: number; beforeSeq?: number; afterSeq?: number; signal?: AbortSignal }) => {
  const query = new URLSearchParams({ pageSize: String(options.pageSize || 50) })
  if (options.beforeSeq) query.set('beforeSeq', String(options.beforeSeq))
  if (options.afterSeq !== undefined) query.set('afterSeq', String(options.afterSeq))
  return read<ChatMessagePage>(`messages?${query}`, options.signal)
}
export const listChatFriends = () => read<ChatFriend[]>('friends')
export const listChatFriendRequests = () => read<ChatFriendRequest[]>('requests')
export const listChatBlocks = () => read<ChatBlock[]>('blocks')
export const getChatPrivacy = () => read<ChatPrivacy>('privacy')
export const getChatUnread = () => read<ChatUnread>('unread')
export const listChatStickerPacks = async () => packs
export const markChatConversationRead = async () => ({ ok: true, data: null })
// 未验收的命令显式拒绝，绝不转发真实服务。
const unsupported = async (..._args: unknown[]): Promise<never> => { throw new Error('该操作不属于本隔离专项') }
export { unsupported as blockChatUser, unsupported as clearChatConversation, unsupported as createChatConversation,
  unsupported as createChatFriendRequest, unsupported as createChatReport, unsupported as removeChatFriend,
  unsupported as respondChatFriendRequest, unsupported as searchChatUsers, unsupported as sendChatStickerMessage,
  unsupported as sendChatTextMessage, unsupported as unblockChatUser, unsupported as updateChatPrivacy }
