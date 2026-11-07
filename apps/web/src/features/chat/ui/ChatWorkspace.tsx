'use client'

import { publicErrorMessage } from '@/lib/humanErrors'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MessageCircle, MoreHorizontal } from 'lucide-react'
import type {
  ChatBlock,
  ChatConversation,
  ChatFriend,
  ChatFriendRequest,
  ChatMessage,
  ChatSticker,
  ChatStickerPack,
  ChatUser,
} from '@oi-manager/contracts'
import { createClientUUID } from '@/lib/uuid'
import { copyText } from '@/lib/clipboard'
import { useAuth } from '@/features/auth'
import { useChat } from '../model/ChatProvider'
import { Button } from '@/components/ui/Button'
import { Input, SearchField, Switch, Textarea } from '@/components/ui/FormControls'
import { ConfirmDialog, FormDialog } from '@/components/ui/Dialogs'
import { IconButton, Menu } from '@/components/ui/OverlayPrimitives'
import { Empty } from '@/components/ui/Empty'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Tabs } from '@/components/ui/Tabs'
import { useToast } from '@/components/ui/Toast'
import { UserAvatar } from '@/components/user/UserAvatar'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { StickerPicker } from './StickerPicker'
import { StickerMessage } from './StickerMessage'
import {
  blockChatUser,
  clearChatConversation,
  createChatConversation,
  createChatFriendRequest,
  createChatReport,
  getChatPrivacy,
  listChatBlocks,
  listChatConversations,
  listChatFriendRequests,
  listChatFriends,
  listChatMessages,
  listChatStickerPacks,
  markChatConversationRead,
  removeChatFriend,
  respondChatFriendRequest,
  searchChatUsers,
  sendChatStickerMessage,
  sendChatTextMessage,
  unblockChatUser,
  updateChatPrivacy,
} from '../api/chatApi'
import styles from './ChatWorkspace.module.css'

const contactRequestStatusLabel = (status: string) => ({ pending: '待处理', accepted: '已接受', rejected: '已拒绝', cancelled: '已撤销' } as Record<string, string>)[status] || '状态待确认'

type Tab = 'messages' | 'contacts' | 'requests' | 'blocks'
type ConfirmAction = 'clear' | 'remove' | 'block' | null

const mergeMessages = (current: ChatMessage[], incoming: ChatMessage[]) => [...new Map([...current, ...incoming].map(message => [message.id, message])).values()].sort((left, right) => left.seq - right.seq)
const eventConversationId = (data: string): number | undefined => {
  try {
    const value = JSON.parse(data)?.conversationId
    const id = typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? Number(value) : NaN
    return Number.isSafeInteger(id) && id > 0 ? id : undefined
  }
  catch { return undefined }
}

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const monthDay = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' })
const fullDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' })

function isSameDay(left: Date, right: Date) {
  return left.getFullYear() === right.getFullYear() && left.getMonth() === right.getMonth() && left.getDate() === right.getDate()
}

function formatMessageTime(value: string) {
  const date = new Date(value)
  const now = new Date()
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (isSameDay(date, now)) return clock.format(date)
  if (isSameDay(date, yesterday)) return `昨天 ${clock.format(date)}`
  if (date.getFullYear() === now.getFullYear()) return `${monthDay.format(date)} ${clock.format(date)}`
  return fullDate.format(date)
}

function formatConversationTime(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  const now = new Date()
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (isSameDay(date, now)) return clock.format(date)
  if (isSameDay(date, yesterday)) return '昨天'
  if (date.getFullYear() === now.getFullYear()) return monthDay.format(date)
  return fullDate.format(date)
}

function groupMessages(messages: ChatMessage[]) {
  return messages.reduce<Array<{ senderUserId: number; messages: ChatMessage[] }>>((groups, message) => {
    const previous = groups.at(-1)
    const previousMessage = previous?.messages.at(-1)
    const closeInTime = previousMessage && new Date(message.createdAt).getTime() - new Date(previousMessage.createdAt).getTime() <= 3 * 60_000
    if (previous?.senderUserId === message.senderUserId && closeInTime) previous.messages.push(message)
    else groups.push({ senderUserId: message.senderUserId, messages: [message] })
    return groups
  }, [])
}

export default function ChatWorkspace() {
  const { user } = useAuth()
  const { refreshUnread, subscribe } = useChat()
  const toast = useToast()
  const { searchParams, updateQuery } = useUrlQuery()
  const requestedTab = searchParams.get('chatTab')
  const tab: Tab = requestedTab === 'contacts' || requestedTab === 'requests' || requestedTab === 'blocks' ? requestedTab : 'messages'
  const selectedId = (() => {
    const value = Number(searchParams.get('conversation'))
    return Number.isSafeInteger(value) && value > 0 ? value : undefined
  })()
  const query = searchParams.get('chatQ') || ''
  const setTab = (next: Tab) => updateQuery({ chatTab: next === 'messages' ? null : next })
  const setSelectedId = (next?: number) => updateQuery({ conversation: next ? String(next) : null })
  const setQuery = (next: string) => updateQuery({ chatQ: next || null })
  const [conversations, setConversations] = useState<ChatConversation[]>([])
  const [conversationsLoading, setConversationsLoading] = useState(true)
  const [conversationsError, setConversationsError] = useState<string>()
  const [conversationCursor, setConversationCursor] = useState<string | null>(null)
  const [friends, setFriends] = useState<ChatFriend[]>([])
  const [requests, setRequests] = useState<ChatFriendRequest[]>([])
  const [blocks, setBlocks] = useState<ChatBlock[]>([])
  const [relationsLoading, setRelationsLoading] = useState(true)
  const [relationsError, setRelationsError] = useState<string>()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [messagesError, setMessagesError] = useState<string>()
  const [messagesReloadKey, setMessagesReloadKey] = useState(0)
  const [hasMoreBefore, setHasMoreBefore] = useState(false)
  const [loadingBefore, setLoadingBefore] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [draftsLoadedFor, setDraftsLoadedFor] = useState<string | number>()
  const [newMessageCount, setNewMessageCount] = useState(0)
  const [results, setResults] = useState<ChatUser[]>([])
  const [requestMessage, setRequestMessage] = useState('')
  const [requestTarget, setRequestTarget] = useState<ChatUser>()
  const [reportMessage, setReportMessage] = useState<ChatMessage>()
  const [reportReason, setReportReason] = useState('骚扰或不当内容')
  const [privacy, setPrivacy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stickerPacks, setStickerPacks] = useState<ChatStickerPack[]>([])
  const [recentStickerIds, setRecentStickerIds] = useState<number[]>([])
  const [sendingStickerId, setSendingStickerId] = useState<number>()
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null)
  const [actionTarget, setActionTarget] = useState<ChatUser>()
  const messagesRef = useRef<ChatMessage[]>([])
  const selectedRef = useRef<number>()
  const loadVersion = useRef(0)
  const messageListRef = useRef<HTMLDivElement>(null)
  const nearBottomRef = useRef(true)
  const sendingRef = useRef(false)
  const pendingSendRef = useRef<Record<string, { content: string; clientMessageId: string }>>({})
  const pendingStickerRef = useRef<Record<string, { stickerId: string; clientMessageId: string }>>({})
  const composerRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => { messagesRef.current = messages }, [messages])
  useEffect(() => { selectedRef.current = selectedId }, [selectedId])
  const selected = useMemo(() => conversations.find(item => item.id === selectedId), [conversations, selectedId])
  const messageGroups = useMemo(() => groupMessages(messages), [messages])
  const draft = selectedId ? drafts[selectedId] || '' : ''

  useEffect(() => {
    const owner = user?.userId
    if (!owner) {
      setDrafts({})
      setDraftsLoadedFor(undefined)
      return
    }
    let restored: Record<string, string> = {}
    try {
      const parsed = JSON.parse(localStorage.getItem(`chat-drafts:${owner}`) || '{}')
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        restored = Object.fromEntries(
          Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && Boolean(entry[1])),
        )
      }
    } catch {
      restored = {}
    }
    setDrafts(restored)
    setDraftsLoadedFor(owner)
  }, [user?.userId])

  useEffect(() => {
    const owner = user?.userId
    if (!owner || draftsLoadedFor !== owner) return
    const timer = window.setTimeout(() => {
      const nonEmpty = Object.fromEntries(Object.entries(drafts).filter(([, content]) => Boolean(content)))
      try {
        if (Object.keys(nonEmpty).length) localStorage.setItem(`chat-drafts:${owner}`, JSON.stringify(nonEmpty))
        else localStorage.removeItem(`chat-drafts:${owner}`)
      } catch { /* keep the in-memory draft when browser storage is unavailable */ }
    }, 300)
    return () => window.clearTimeout(timer)
  }, [drafts, draftsLoadedFor, user?.userId])

  useEffect(() => {
    const element = composerRef.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 140)}px`
  }, [draft, selectedId])

  const loadConversations = useCallback(async (append = false, cursor?: string | null) => {
    if (!append) setConversationsLoading(true)
    setConversationsError(undefined)
    try {
      const page = await listChatConversations({ scope: 'all', cursor })
      setConversations(current => append ? [...current, ...page.items.filter(item => !current.some(existing => existing.id === item.id))] : page.items)
      setConversationCursor(page.nextCursor || null)
    } catch {
      setConversationsError('会话列表加载失败，请重试。')
    } finally {
      if (!append) setConversationsLoading(false)
    }
  }, [])

  const loadRelations = useCallback(async () => {
    setRelationsLoading(true)
    setRelationsError(undefined)
    const results = await Promise.allSettled([
      listChatFriends(),
      listChatFriendRequests(),
      listChatBlocks(),
      getChatPrivacy(),
    ])
    if (results[0].status === 'fulfilled') setFriends(results[0].value)
    if (results[1].status === 'fulfilled') setRequests(results[1].value)
    if (results[2].status === 'fulfilled') setBlocks(results[2].value)
    if (results[3].status === 'fulfilled') setPrivacy(results[3].value.allowExactUsernameDiscovery)
    if (results.some(result => result.status === 'rejected')) {
      setRelationsError('部分联系人数据加载失败，当前内容可能不是最新状态。')
    }
    setRelationsLoading(false)
  }, [])

  const markVisibleRead = useCallback(async (conversationId: number, throughSeq?: number) => {
    if (!throughSeq) return
    const response = await markChatConversationRead(conversationId, throughSeq)
    if (!response.ok || selectedRef.current !== conversationId) return
    setConversations(current => current.map(item => item.id === conversationId ? { ...item, unreadCount: 0 } : item))
    await refreshUnread()
  }, [refreshUnread])

  useEffect(() => {
    setConversations([])
    setConversationCursor(null)
    void loadConversations()
  }, [loadConversations])
  useEffect(() => { void loadRelations() }, [loadRelations])
  useEffect(() => {
    void listChatStickerPacks().then(packs => {
      setStickerPacks(packs)
      const valid = new Set(packs.flatMap(pack => pack.stickers.map(sticker => sticker.id)))
      try {
        const stored = JSON.parse(localStorage.getItem(`chat-recent-stickers:${user?.userId || 'anonymous'}`) || '[]')
        if (Array.isArray(stored)) setRecentStickerIds(stored.filter(id => typeof id === 'number' && valid.has(id)).slice(0, 24))
      } catch { setRecentStickerIds([]) }
    }).catch(error => {
      setStickerPacks([])
      toast.error(publicErrorMessage(error, '表情包加载失败'))
    })
  }, [toast, user?.userId])
  useEffect(() => {
    if (!selectedId) { messagesRef.current = []; setMessages([]); setHasMoreBefore(false); setMessagesLoading(false); setMessagesError(undefined); return }
    const controller = new AbortController()
    const version = ++loadVersion.current
    messagesRef.current = []
    setMessages([])
    setHasMoreBefore(false)
    setMessagesLoading(true)
    setNewMessageCount(0)
    void (async () => {
      setMessagesError(undefined)
      try {
        const page = await listChatMessages(selectedId, { pageSize: 50, signal: controller.signal })
        if (controller.signal.aborted || version !== loadVersion.current) return
        setMessages(page.items)
        setHasMoreBefore(page.page.hasMoreBefore)
        setMessagesLoading(false)
        requestAnimationFrame(() => { if (messageListRef.current) messageListRef.current.scrollTop = messageListRef.current.scrollHeight })
        await markVisibleRead(selectedId, page.page.newestSeq)
      } catch {
        if (!controller.signal.aborted && version === loadVersion.current) {
          setMessagesLoading(false)
          setMessagesError('消息加载失败，请重试。')
          toast.error('消息加载失败，请重试')
        }
      }
    })()
    return () => controller.abort()
  }, [markVisibleRead, messagesReloadKey, selectedId, toast])

  const loadNewMessages = useCallback(async (conversationId: number) => {
    if (selectedRef.current !== conversationId) return
    const version = loadVersion.current
    try {
      let afterSeq = messagesRef.current.at(-1)?.seq || 0
      const collected: ChatMessage[] = []
      for (let page = 0; page < 20; page += 1) {
        const response = await listChatMessages(conversationId, { pageSize: 100, afterSeq })
        if (selectedRef.current !== conversationId || version !== loadVersion.current) return
        collected.push(...response.items)
        afterSeq = response.page.newestSeq || afterSeq
        if (!response.page.hasMoreAfter) break
      }
      if (!collected.length) return
      setMessages(current => mergeMessages(current, collected))
      if (nearBottomRef.current) {
        requestAnimationFrame(() => { if (messageListRef.current) messageListRef.current.scrollTop = messageListRef.current.scrollHeight })
        await markVisibleRead(conversationId, afterSeq)
      } else setNewMessageCount(current => current + collected.filter(message => message.senderUserId !== user?.userId).length)
    } catch { /* the next durable event or fallback refresh resumes from the last sequence */ }
  }, [markVisibleRead, user?.userId])

  const reloadSelectedMessages = useCallback(() => {
    if (!selectedRef.current) return
    // 立即使旧请求失效，再由选中会话的 effect 重取最新页；不改动输入草稿。
    loadVersion.current += 1
    messagesRef.current = []
    setMessages([])
    setHasMoreBefore(false)
    setLoadingBefore(false)
    setNewMessageCount(0)
    setMessagesLoading(true)
    setMessagesReloadKey(value => value + 1)
  }, [])

  useEffect(() => subscribe(events => {
    const types = new Set(events.map(event => event.type))
    const reloadCurrent = types.has('resync_required') || events.some(event => event.type === 'conversation_retained' && eventConversationId(event.data) === selectedRef.current)
    if (reloadCurrent) reloadSelectedMessages()
    if (types.has('resync_required')) { void loadRelations(); void loadConversations() }
    if (types.has('message_created')) {
      void loadConversations()
      if (!reloadCurrent && selectedRef.current && events.some(event => event.type === 'message_created' && eventConversationId(event.data) === selectedRef.current)) void loadNewMessages(selectedRef.current)
    }
    if ([...types].some(type => type.startsWith('friend_request_') || type === 'friendship_removed' || type === 'block_updated')) { void loadRelations(); void loadConversations() }
    if ([...types].some(type => type.startsWith('conversation_'))) void loadConversations()
  }), [loadConversations, loadNewMessages, loadRelations, reloadSelectedMessages, subscribe])

  const loadOlder = async () => {
    const oldestSeq = messagesRef.current[0]?.seq
    if (!selectedId || !oldestSeq || loadingBefore) return
    const version = loadVersion.current
    const element = messageListRef.current
    const previousHeight = element?.scrollHeight || 0
    setLoadingBefore(true)
    try {
      const response = await listChatMessages(selectedId, { pageSize: 50, beforeSeq: oldestSeq })
      if (selectedRef.current !== selectedId || version !== loadVersion.current) return
      setMessages(current => mergeMessages(response.items, current))
      setHasMoreBefore(response.page.hasMoreBefore)
      requestAnimationFrame(() => { if (element) element.scrollTop += element.scrollHeight - previousHeight })
    } catch { if (version === loadVersion.current) toast.error('更早消息加载失败') }
    finally { if (version === loadVersion.current) setLoadingBefore(false) }
  }

  const search = async () => {
    if (query.trim().length < 2) return
    try { setResults(await searchChatUsers(query.trim())) } catch (error) { toast.error(publicErrorMessage(error, '搜索失败')) }
  }
  const sendRequest = async () => {
    if (!requestTarget) return
    setBusy(true)
    const response = await createChatFriendRequest({ addresseeId: requestTarget.id, ...(requestMessage.trim() ? { message: requestMessage } : {}) })
    setBusy(false)
    if (!response.ok) return toast.error(response.error.userMessage || '申请发送失败')
    setRequestTarget(undefined); setRequestMessage(''); toast.success('联系申请已发送'); await loadRelations()
  }
  const actRequest = async (request: ChatFriendRequest, action: 'accept' | 'reject' | 'cancel') => {
    const response = await respondChatFriendRequest(request.id, action)
    if (!response.ok) toast.error(response.error.userMessage || '操作失败')
    await loadRelations()
  }
  const openFriend = async (friend: ChatFriend) => {
    const response = await createChatConversation(friend.user.id)
    if (!response.ok) return toast.error(response.error.userMessage || '无法创建会话')
    await loadConversations(); setSelectedId(Number(response.data.id)); setTab('messages')
  }
  const send = async () => {
    const conversationId = selectedId
    const content = conversationId ? drafts[conversationId]?.trim() : ''
    if (!conversationId || !content || sendingRef.current) return
    const version = loadVersion.current
    const pending = pendingSendRef.current[conversationId]
    const clientMessageId = pending?.content === content ? pending.clientMessageId : createClientUUID()
    pendingSendRef.current[conversationId] = { content, clientMessageId }
    sendingRef.current = true
    setBusy(true)
    try {
      const response = await sendChatTextMessage(conversationId, content, clientMessageId)
      if (!response.ok) return toast.error(response.error.userMessage || '发送失败')
      delete pendingSendRef.current[conversationId]
      setDrafts(current => ({ ...current, [conversationId]: '' }))
      if (selectedRef.current === conversationId && version === loadVersion.current) {
        setMessages(current => mergeMessages(current, [response.data]))
        requestAnimationFrame(() => { if (messageListRef.current) messageListRef.current.scrollTop = messageListRef.current.scrollHeight })
      }
      await loadConversations()
    } catch {
      toast.error('发送失败，请稍后重试')
    } finally {
      sendingRef.current = false
      setBusy(false)
    }
  }
  const sendSticker = async (sticker: ChatSticker) => {
    const conversationId = selectedId
    if (!conversationId || sendingRef.current) return false
    const version = loadVersion.current
    const pending = pendingStickerRef.current[conversationId]
    const clientMessageId = pending?.stickerId === String(sticker.id) ? pending.clientMessageId : createClientUUID()
    pendingStickerRef.current[conversationId] = { stickerId: String(sticker.id), clientMessageId }
    sendingRef.current = true
    setSendingStickerId(Number(sticker.id))
    try {
      const response = await sendChatStickerMessage(conversationId, sticker, clientMessageId)
      if (!response.ok) { toast.error(response.error.userMessage || '表情发送失败'); return false }
      delete pendingStickerRef.current[conversationId]
      if (selectedRef.current === conversationId && version === loadVersion.current) {
        setMessages(current => mergeMessages(current, [response.data]))
        requestAnimationFrame(() => { if (messageListRef.current) messageListRef.current.scrollTop = messageListRef.current.scrollHeight })
      }
      const nextRecent = [sticker.id, ...recentStickerIds.filter(id => id !== sticker.id)].slice(0, 24)
      setRecentStickerIds(nextRecent)
      try { localStorage.setItem(`chat-recent-stickers:${user?.userId || 'anonymous'}`, JSON.stringify(nextRecent)) } catch { /* storage unavailable */ }
      await loadConversations()
      return true
    } catch { toast.error('表情发送失败，请稍后重试'); return false }
    finally { sendingRef.current = false; setSendingStickerId(undefined) }
  }
  const submitReport = async () => {
    if (!reportMessage) return
    setBusy(true)
    const response = await createChatReport(reportMessage.id, reportReason)
    setBusy(false)
    if (!response.ok) return toast.error(response.error.userMessage || '举报提交失败')
    setReportMessage(undefined); toast.success('举报已提交，平台将进行审核')
  }

  const runConversationAction = async () => {
    const target = actionTarget || selected?.other
    if (confirmAction === 'clear' && !selected) return
    if ((confirmAction === 'remove' || confirmAction === 'block') && !target) return
    setBusy(true)
    let failure: string | undefined
    if (confirmAction === 'clear') {
      const result = await clearChatConversation(selected!.id)
      if (!result.ok) failure = result.error.userMessage
    } else if (confirmAction === 'remove') {
      const result = await removeChatFriend(target!.id)
      if (!result.ok) failure = result.error.userMessage
    } else if (confirmAction === 'block') {
      const result = await blockChatUser(target!.id)
      if (!result.ok) failure = result.error.userMessage
    }
    setBusy(false)
    if (failure) return toast.error(failure || '操作失败')
    if (confirmAction === 'clear') { setMessages([]); setHasMoreBefore(false); await refreshUnread() }
    setConfirmAction(null); setActionTarget(undefined); await loadRelations(); await loadConversations()
  }

  const pending = requests.filter(item => item.status === 'pending')
  const confirmation = confirmAction === 'clear'
    ? { title: '清空聊天记录？', message: '只会隐藏你看到的现有历史，不影响对方；后续新消息仍会显示。', text: '清空记录' }
    : confirmAction === 'remove'
      ? { title: '移除联系人？', message: '聊天历史会保留，但双方无法继续发送消息；以后可以重新建立联系。', text: '移除联系人' }
      : { title: '拉黑联系人？', message: '将解除联系人关系，并阻止搜索、联系申请和消息。解除拉黑不会自动恢复关系。', text: '确认拉黑' }

  return <PageFrame width="workbench">
    <PageHeader title="联系人与私信" description="私聊属于平台账号空间，不随当前学校身份变化。" actions={<Switch label="允许完整用户名找到我" description="默认关闭；共享学校或团队成员不受此项影响。" checked={privacy} disabled={relationsLoading} onChange={async checked => { try { const response = await updateChatPrivacy({ allowExactUsernameDiscovery: checked }); if (response.ok) setPrivacy(checked); else toast.error(response.error.userMessage || '设置失败') } catch { toast.error('设置保存失败，请稍后重试') } }} />} />
    <Tabs<Tab> value={tab} onChange={setTab} items={[{ value: 'messages', label: '消息' }, { value: 'contacts', label: '联系人', count: friends.length }, { value: 'requests', label: '联系申请', count: pending.length }, { value: 'blocks', label: '黑名单', count: blocks.length }]} />

    {tab === 'messages' && <div className={styles.workspace}>
      <aside className={`${styles.panel} ${selectedId ? styles.mobileHidden : ''}`} aria-label="会话列表">
        <div className={styles.panelHeader}><h2>最近会话</h2></div>
        {conversationsError && conversations.length > 0 && <div className={styles.actions} role="alert"><span>{conversationsError}</span><Button variant="ghost" onClick={() => void loadConversations()}>重试</Button></div>}
        {conversationsError && conversations.length === 0 ? <Empty title="会话加载失败" description={conversationsError} action={<Button onClick={() => void loadConversations()}>重新加载</Button>} /> : conversationsLoading && conversations.length === 0 ? <div className={styles.chatEmpty} role="status">正在加载会话…</div> : conversations.length === 0 ? <Empty title="暂无会话" description="从联系人列表选择联系人开始聊天。" /> : conversations.map(item => <Button key={item.id} variant="ghost" className={`${styles.conversation} ${item.id === selectedId ? styles.active : ''}`} aria-pressed={item.id === selectedId} onClick={() => setSelectedId(item.id)}><UserAvatar avatar={item.other.avatar} username={item.other.username} decorative /><span className={styles.conversationBody}><span className={styles.conversationTop}><strong>{item.other.username}</strong><time>{formatConversationTime(item.lastMessageAt)}</time></span><span className={styles.conversationBottom}><span>{item.lastMessagePreview || '尚无消息'}</span>{item.unreadCount > 0 && <b aria-label={`${item.unreadCount} 条未读消息`}>{item.unreadCount}</b>}</span></span></Button>)}
        {conversationCursor && <Button variant="secondary" className={styles.loadMore} onClick={() => void loadConversations(true, conversationCursor)}>加载更多会话</Button>}
      </aside>
      <section className={`${styles.chat} ${!selectedId ? styles.mobileHiddenDetail : ''}`}>
        {!selected ? <div className={styles.chatEmpty}><Empty icon={<MessageCircle size={30} />} title="选择一个会话" description="消息内容只对会话双方可见。" /></div> : <>
          <header className={styles.chatHeader}><Button variant="ghost" className={styles.back} onClick={() => setSelectedId(undefined)}>返回</Button><UserAvatar avatar={selected.other.avatar} username={selected.other.username} decorative /><div className={styles.peerSummary}><strong>{selected.other.username}</strong><span>@{selected.other.username} · {selected.canSend ? '联系人' : '当前不是联系人，无法发送'}</span></div><Menu trigger={<IconButton variant="ghost" aria-label="会话操作"><MoreHorizontal size={18} /></IconButton>} items={[{ key: 'clear', label: '清空聊天记录', danger: true, onSelect: () => setConfirmAction('clear') }, { key: 'remove', label: '移除联系人', danger: true, disabled: !selected.canSend, onSelect: () => setConfirmAction('remove') }, { key: 'block', label: '拉黑', danger: true, onSelect: () => setConfirmAction('block') }]} /></header>
          <div className={styles.messageList} ref={messageListRef} onScroll={event => { const element = event.currentTarget; nearBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80; if (nearBottomRef.current) { setNewMessageCount(0); void markVisibleRead(selected.id, messagesRef.current.at(-1)?.seq) } }}>
            <div className={`${styles.messageFlow} ${messages.length === 0 ? styles.emptyFlow : ''}`}>
              {hasMoreBefore && <Button variant="ghost" loading={loadingBefore} onClick={() => void loadOlder()}>加载更早消息</Button>}
              {messagesLoading ? <div className={styles.chatEmpty} role="status">正在加载消息…</div> : messagesError ? <div className={styles.chatEmpty}><Empty icon={<MessageCircle size={30} />} title="消息加载失败" description={messagesError} action={<Button onClick={() => setMessagesReloadKey(value => value + 1)}>重新加载</Button>} /></div> : messages.length === 0 ? <div className={styles.chatEmpty}><Empty icon={<MessageCircle size={30} />} title="还没有消息" description="发条消息开始交流。" /></div> : messageGroups.map(group => { const mine = group.senderUserId === user?.userId; return <section key={group.messages[0].id} className={`${styles.messageGroup} ${mine ? styles.mine : ''}`}>{!mine && <UserAvatar avatar={selected.other.avatar} username={selected.other.username} size="sm" decorative />}<div className={styles.groupMessages}>{group.messages.map(message => { const isSticker = message.type === 'sticker' && message.sticker; return <article key={message.id} className={`${styles.message} ${mine ? styles.mine : ''} ${isSticker ? styles.stickerMessage : ''}`}><div>{isSticker ? <StickerMessage sticker={message.sticker!} fallback={message.content} /> : message.content}</div><footer><time>{formatMessageTime(message.createdAt)}</time>{!mine && <Menu label="消息操作" side="top" trigger={<IconButton className={styles.messageAction} variant="ghost" aria-label="消息操作"><MoreHorizontal size={14} /></IconButton>} items={[...(isSticker ? [] : [{ key: 'copy', label: '复制', onSelect: () => { void copyText(message.content).then(() => toast.success('消息已复制')).catch(() => toast.error('当前浏览器无法复制')) } }]), { key: 'report', label: '举报', danger: true, onSelect: () => setReportMessage(message) }]} />}</footer></article>})}</div></section> })}
            </div>
            {newMessageCount > 0 && <Button className={styles.newMessages} onClick={() => { if (messageListRef.current) messageListRef.current.scrollTop = messageListRef.current.scrollHeight; setNewMessageCount(0) }}>↓ {newMessageCount} 条新消息</Button>}
          </div>
          <div className={styles.composer}><StickerPicker packs={stickerPacks} recentIds={recentStickerIds} sending={sendingStickerId} disabled={!selected.canSend} onSelect={sendSticker} /><Textarea ref={composerRef} className={styles.composerInput} aria-label="消息内容" rows={1} maxLength={5000} value={draft} disabled={!selected.canSend || busy} onChange={event => setDrafts(current => ({ ...current, [selected.id]: event.target.value }))} onKeyDown={event => { if (event.nativeEvent.isComposing) return; if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send() } }} placeholder={selected.canSend ? '输入消息，Enter 发送，Shift+Enter 换行' : '重新成为联系人后才能继续发送'} /><Button disabled={!selected.canSend || !draft.trim()} loading={busy} onClick={() => void send()}>发送</Button></div>
        </>}
      </section>
    </div>}

    {tab === 'contacts' && <section className={styles.stack}><div className={styles.search}><SearchField aria-label="搜索用户" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void search() }} placeholder="搜索共享成员，或输入完整用户名" /><Button onClick={() => void search()}>搜索</Button></div>{results.map(result => <article className={styles.row} key={result.id}><div className={styles.rowIdentity}><UserAvatar avatar={result.avatar} username={result.username} decorative /><div><strong>{result.username}</strong><span>@{result.username} · {result.discovery === 'shared' ? '共享学校或团队' : '完整用户名匹配'}</span></div></div><Button variant="secondary" onClick={() => setRequestTarget(result)}>添加联系人</Button></article>)}<h2>我的联系人</h2>
      {relationsError && <div className={styles.actions} role="alert"><span>{relationsError}</span><Button variant="ghost" onClick={() => void loadRelations()}>重试</Button></div>}
      {relationsLoading && friends.length === 0 ? <div role="status">正在加载联系人…</div> : friends.length === 0 ? <Empty title="暂无联系人" description="搜索用户并发送联系申请。" /> : friends.map(friend => <article className={styles.row} key={friend.friendshipId}><div className={styles.rowIdentity}><UserAvatar avatar={friend.user.avatar} username={friend.user.username} decorative /><div><strong>{friend.user.username}</strong><span>@{friend.user.username} · 建立联系于 {new Date(friend.since).toLocaleDateString('zh-CN')}</span></div></div><div className={styles.actions}><Button onClick={() => void openFriend(friend)}>发消息</Button><Button variant="secondary" onClick={() => { setActionTarget(friend.user); setConfirmAction('remove') }}>移除联系人</Button><Button variant="danger" onClick={() => { setActionTarget(friend.user); setConfirmAction('block') }}>拉黑</Button></div></article>)}</section>}

    {tab === 'requests' && <section className={styles.stack}>
      {relationsError && <div className={styles.actions} role="alert"><span>{relationsError}</span><Button variant="ghost" onClick={() => void loadRelations()}>重试</Button></div>}
      {relationsLoading && requests.length === 0 ? <div role="status">正在加载联系申请…</div> : requests.length === 0 ? <Empty title="暂无联系申请" description="收到和发出的申请会显示在这里。" /> : requests.map(request => { const incoming = request.addresseeId === user?.userId; const peer = incoming ? request.Requester : request.Addressee; return <article className={styles.row} key={request.id}><div className={styles.rowIdentity}><UserAvatar avatar={peer.avatar} username={peer.username} decorative /><div><strong>{peer.username}</strong><span>@{peer.username} · {incoming ? '向你发送联系申请' : '你发送的联系申请'} · {contactRequestStatusLabel(request.status)}</span>{request.message && <p>{request.message}</p>}</div></div>{request.status === 'pending' && <div className={styles.actions}>{incoming ? <><Button onClick={() => void actRequest(request, 'accept')}>接受</Button><Button variant="secondary" onClick={() => void actRequest(request, 'reject')}>拒绝</Button></> : <Button variant="secondary" onClick={() => void actRequest(request, 'cancel')}>撤销</Button>}</div>}</article> })}</section>}

    {tab === 'blocks' && <section className={styles.stack}>
      {relationsError && <div className={styles.actions} role="alert"><span>{relationsError}</span><Button variant="ghost" onClick={() => void loadRelations()}>重试</Button></div>}
      {relationsLoading && blocks.length === 0 ? <div role="status">正在加载黑名单…</div> : blocks.length === 0 ? <Empty title="黑名单为空" description="被拉黑的用户不能向你发送联系申请或消息。" /> : blocks.map(block => <article className={styles.row} key={block.id}><div className={styles.rowIdentity}><UserAvatar avatar={block.Blocked.avatar} username={block.Blocked.username} decorative /><div><strong>{block.Blocked.username}</strong><span>@{block.Blocked.username}</span></div></div><Button variant="secondary" onClick={async () => { try { const result = await unblockChatUser(block.blockedId); if (!result.ok) toast.error(result.error.userMessage); else toast.success('已解除拉黑') } catch { toast.error('解除拉黑失败，请稍后重试') } await loadRelations() }}>解除拉黑</Button></article>)}</section>}

    <FormDialog isOpen={Boolean(requestTarget)} onClose={() => setRequestTarget(undefined)} onSubmit={() => void sendRequest()} title={`添加 ${requestTarget?.username || ''} 为联系人`} submitText="发送申请" loading={busy} dirty={Boolean(requestMessage)}><label className={styles.field}>申请附言（可选）<Textarea value={requestMessage} maxLength={500} rows={4} onChange={event => setRequestMessage(event.target.value)} /></label></FormDialog>
    <FormDialog isOpen={Boolean(reportMessage)} onClose={() => setReportMessage(undefined)} onSubmit={() => void submitReport()} title="举报消息" description="平台管理员只能在举报审核中查看有限上下文，所有查看都会记录审计。" submitText="提交举报" danger loading={busy}><label className={styles.field}>举报原因<Input value={reportReason} maxLength={100} onChange={event => setReportReason(event.target.value)} /></label></FormDialog>
    <ConfirmDialog isOpen={Boolean(confirmAction)} onClose={() => { setConfirmAction(null); setActionTarget(undefined) }} onConfirm={() => void runConversationAction()} title={confirmation.title} message={confirmation.message} confirmText={confirmation.text} danger loading={busy} />
  </PageFrame>
}
