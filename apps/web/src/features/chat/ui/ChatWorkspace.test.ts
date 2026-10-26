import fs from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'

const source = fs.readFileSync(new URL('./ChatWorkspace.tsx', import.meta.url), 'utf8')
const ast = ts.createSourceFile('ChatWorkspace.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const nodes: ts.Node[] = []
function visit(node: ts.Node) { nodes.push(node); ts.forEachChild(node, visit) }
visit(ast)
function variable(name: string) {
  const node = nodes.find(node => ts.isVariableDeclaration(node) && node.name.getText(ast) === name) as ts.VariableDeclaration | undefined
  if (!node?.initializer) throw new Error(`找不到待测函数：${name}`)
  return ts.isCallExpression(node.initializer) ? node.initializer.arguments[0] : node.initializer
}
function effect(fragment: string) {
  const node = nodes.find(node => ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes(fragment)) as ts.CallExpression | undefined
  if (!node) throw new Error(`找不到待测 effect：${fragment}`)
  return node.arguments[0]
}
// 从 AST 取实际闭包，注入 API/React 状态边界，以低资源异步测试覆盖真实处理逻辑。
type HarnessHandler = (...args: unknown[]) => unknown
function bind<T = HarnessHandler>(node: ts.Node, scope: Record<string, unknown>): T {
  const { outputText } = ts.transpileModule(`const handler = ${node.getText(ast)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } })
  return new Function(...Object.keys(scope), `${outputText}; return handler`)(...Object.values(scope)) as T
}
function state<T>(initial: T) {
  let current = initial
  return { get current() { return current }, set: vi.fn((next: T | ((value: T) => T)) => { current = typeof next === 'function' ? (next as (value: T) => T)(current) : next }) }
}
const message = (id: number) => ({ id, seq: id, conversationId: 7, senderUserId: 2, content: `消息${id}`, type: 'text', createdAt: '2026-10-26T12:00:00Z' })
const page = (id: number) => ({ items: [message(id)], page: { hasMoreBefore: true, hasMoreAfter: false, newestSeq: id } })
function deferred() {
  let resolve!: (value: ReturnType<typeof page>) => void
  let reject!: (error: Error) => void
  const promise = new Promise<ReturnType<typeof page>>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function fixture() {
  const messages = state([message(10)])
  const reloadKey = state(0)
  const scope = {
    selectedId: 7,
    selectedRef: { current: 7 as number | undefined },
    loadVersion: { current: 1 },
    messagesRef: { current: [message(10)] },
    messageListRef: { current: null },
    nearBottomRef: { current: false },
    loadingBefore: false,
    user: { userId: 1 },
    setMessages: messages.set,
    setMessagesReloadKey: reloadKey.set,
    setMessagesLoading: vi.fn(), setMessagesError: vi.fn(),
    setHasMoreBefore: vi.fn(), setLoadingBefore: vi.fn(), setNewMessageCount: vi.fn(),
    setDrafts: vi.fn(),
    toast: { error: vi.fn() },
    listChatMessages: vi.fn().mockResolvedValue(page(20)),
    markVisibleRead: vi.fn(),
    loadRelations: vi.fn(), loadConversations: vi.fn(),
    requestAnimationFrame: vi.fn(),
    mergeMessages: bind(variable('mergeMessages'), {}),
    eventConversationId: bind(variable('eventConversationId'), {}),
  }
  const reloadSelectedMessages = vi.fn(bind<() => void>(variable('reloadSelectedMessages'), scope))
  const loadNewMessages = vi.fn(bind<(id: number) => Promise<void>>(variable('loadNewMessages'), scope))
  const loadOlder = bind<() => Promise<void>>(variable('loadOlder'), scope)
  const initial = bind<() => () => void>(effect('const controller = new AbortController()'), scope)
  let dispatch!: (events: Array<{ type: string; data: string }>) => void
  bind<() => void>(effect('subscribe(events =>'), { ...scope, reloadSelectedMessages, loadNewMessages, subscribe: (listener: typeof dispatch) => { dispatch = listener } })()
  return { scope, messages, reloadKey, dispatch, initial, loadOlder, loadNewMessages, reloadSelectedMessages }
}
const retained = (conversationId: number | string = 7) => ({ type: 'conversation_retained', data: JSON.stringify({ conversationId }) })

describe('会话归档入口移除', () => {
  it('列表首屏和翻页始终读取 all，并保留历史归档项', async () => {
    const archived = { id: 7, archivedAt: '2026-10-25T12:00:00Z' }
    const conversations = state<Array<{ id: number; archivedAt?: string }>>([])
    const listChatConversations = vi.fn().mockResolvedValue({ items: [archived], nextCursor: 'next' })
    const setConversationCursor = vi.fn()
    const load = bind<(append?: boolean, cursor?: string) => Promise<void>>(variable('loadConversations'), { listChatConversations, setConversations: conversations.set, setConversationCursor, setConversationsLoading: vi.fn(), setConversationsError: vi.fn() })
    await load()
    await load(true, 'next')
    expect(listChatConversations.mock.calls).toEqual([[{ scope: 'all', cursor: undefined }], [{ scope: 'all', cursor: 'next' }]])
    expect(conversations.current).toEqual([archived])
    expect(setConversationCursor).toHaveBeenLastCalledWith('next')
  })

  it('没有归档状态、命令或菜单，保留单方清空和联系人操作', () => {
    expect(source).not.toMatch(/archiveChatConversation|unarchiveChatConversation|archivedAt|setScope|归档/)
    expect(source).toContain('loadConversations(true, conversationCursor)')
    for (const text of ['清空聊天记录', '只会隐藏你看到的现有历史，不影响对方', '移除联系人', '拉黑', '解除拉黑']) expect(source).toContain(text)
    for (const call of ['clearChatConversation(selected!.id)', 'removeChatFriend(target!.id)', 'blockChatUser(target!.id)']) expect(source).toContain(call)
  })
})

describe('容量清理与离线重同步', () => {
  it.each([retained(), retained('7'), { type: 'resync_required', data: '{}' }])('事件 $type 立即清空旧页并通过原 effect 读取最新页，草稿不变', async event => {
    const h = fixture()
    h.dispatch([event])
    expect(h.scope.loadVersion.current).toBe(2)
    expect(h.messages.current).toEqual([])
    expect(h.scope.messagesRef.current).toEqual([])
    expect(h.reloadKey.current).toBe(1)
    expect(h.scope.setLoadingBefore).toHaveBeenLastCalledWith(false)
    expect(h.scope.setNewMessageCount).toHaveBeenLastCalledWith(0)
    expect(h.loadNewMessages).not.toHaveBeenCalled()
    const cleanup = h.initial()
    await setImmediate()
    expect(h.scope.listChatMessages).toHaveBeenCalledWith(7, { pageSize: 50, signal: expect.any(AbortSignal) })
    expect(h.messages.current).toEqual(page(20).items)
    expect(h.scope.setDrafts).not.toHaveBeenCalled()
    cleanup()
  })

  it.each([retained(8), { type: 'conversation_retained', data: '{' }, { type: 'conversation_retained', data: '{}' }])('其他会话或无效事件不重置当前消息', event => {
    const h = fixture()
    h.dispatch([event])
    expect(h.reloadSelectedMessages).not.toHaveBeenCalled()
    expect(h.messages.current).toEqual(page(10).items)
    expect(h.scope.loadConversations).toHaveBeenCalled()
  })

  it('没有打开会话时重同步仍刷新列表，但不请求消息或改动草稿', () => {
    const h = fixture()
    h.scope.selectedRef.current = undefined
    h.dispatch([{ type: 'resync_required', data: '{}' }])
    expect(h.scope.loadConversations).toHaveBeenCalled()
    expect(h.scope.loadRelations).toHaveBeenCalled()
    expect(h.reloadKey.current).toBe(0)
    expect(h.scope.setMessages).not.toHaveBeenCalled()
    expect(h.scope.setDrafts).not.toHaveBeenCalled()
  })

  it('同批含清理和新消息时只重取最新页，不启动增量合并', () => {
    const h = fixture()
    h.dispatch([retained(), { type: 'message_created', data: '{"conversationId":7}' }])
    expect(h.reloadSelectedMessages).toHaveBeenCalledTimes(1)
    expect(h.loadNewMessages).not.toHaveBeenCalled()
  })

  it.each(['initial', 'incremental', 'older'] as const)('清理前在途的 %s 响应不能回填已删消息', async mode => {
    const h = fixture()
    const pending = deferred()
    h.scope.listChatMessages.mockReturnValueOnce(pending.promise)
    const request = mode === 'initial' ? Promise.resolve(h.initial()) : mode === 'older' ? h.loadOlder() : h.loadNewMessages(7)
    h.dispatch([retained()])
    const cleanup = h.initial()
    await setImmediate()
    expect(h.messages.current).toEqual(page(20).items)
    h.scope.setLoadingBefore.mockClear()
    h.scope.setHasMoreBefore.mockClear()
    pending.resolve(page(1))
    const pendingCleanup = await request
    await setImmediate()
    expect(h.messages.current).toEqual(page(20).items)
    expect(h.scope.setHasMoreBefore).not.toHaveBeenCalled()
    expect(h.scope.setLoadingBefore).not.toHaveBeenCalled()
    expect(h.scope.setDrafts).not.toHaveBeenCalled()
    cleanup()
    if (typeof pendingCleanup === 'function') pendingCleanup()
  })

  it('旧历史请求失败不覆盖新一轮加载状态或弹出过期错误', async () => {
    const h = fixture()
    const pending = deferred()
    h.scope.listChatMessages.mockReturnValueOnce(pending.promise)
    const request = h.loadOlder()
    h.dispatch([retained()])
    h.scope.setLoadingBefore.mockClear()
    pending.reject(new Error('过期请求'))
    await request
    expect(h.scope.setLoadingBefore).not.toHaveBeenCalled()
    expect(h.scope.toast.error).not.toHaveBeenCalled()
  })

  it('未发生清理时新消息仍按序去重合并', async () => {
    const h = fixture()
    await h.loadNewMessages(7)
    expect(h.scope.listChatMessages).toHaveBeenCalledWith(7, { pageSize: 100, afterSeq: 10 })
    expect(h.messages.current.map(item => item.id)).toEqual([10, 20])
    expect(h.scope.setNewMessageCount).toHaveBeenCalled()
  })

  it('文本和表情发送的迟到回执也受同一 generation 约束', () => {
    for (const name of ['send', 'sendSticker']) {
      const body = variable(name).getText(ast)
      expect(body).toContain('const version = loadVersion.current')
      expect(body).toContain('selectedRef.current === conversationId && version === loadVersion.current')
    }
  })
})
