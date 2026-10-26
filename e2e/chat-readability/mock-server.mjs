const clients = new Set()
let messages = []
let held = []
let holdMode
let eventId = 0
let calls = []
const message = (id, content = `旧消息 ${id}`) => ({ id, seq: id, conversationId: 7, senderUserId: 2, content, type: 'text', createdAt: '2026-10-26T12:00:00Z' })
const respond = (res, data) => { if (!res.destroyed) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) } }
const emit = (type, data) => {
  eventId += 1
  for (const client of clients) client.write(`id: ${eventId}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
}
function release() { for (const item of held) respond(item.res, item.snapshot); held = [] }
function reset() {
  release()
  for (const client of clients) client.end()
  clients.clear()
  messages = Array.from({ length: 60 }, (_, index) => message(index + 100))
  calls = []; holdMode = undefined
}
reset()
export async function mockRequest(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1:3197')
  if (url.pathname === '/api/chat/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
    res.write(`event: ready\ndata: {"cursor":"${eventId}"}\n\n`)
    clients.add(res)
    res.on('close', () => clients.delete(res))
    return true
  }
  if (url.pathname === '/__harness/stats') {
    respond(res, { clients: clients.size, held: held.map(item => item.mode), calls }); return true
  }
  if (url.pathname === '/__harness/control' && req.method === 'POST') {
    let body = ''
    for await (const chunk of req) body += chunk
    const command = JSON.parse(body)
    if (command.op === 'reset') reset()
    else if (command.op === 'hold') holdMode = command.mode
    else if (command.op === 'release') release()
    else if (command.op === 'new') {
      messages.push(message(160, '待清理的迟到增量'))
      emit('message_created', { conversationId: 7 })
    } else if (command.op === 'retain' || command.op === 'resync') {
      messages = [message(200, '清理后保留的最新消息')]
      emit(command.op === 'retain' ? 'conversation_retained' : 'resync_required', command.op === 'retain' ? { conversationId: 7 } : { cursor: String(eventId + 1) })
    } else throw new Error('未知隔离控制命令')
    respond(res, { ok: true }); return true
  }
  if (!url.pathname.startsWith('/__harness/api/')) return false
  const endpoint = url.pathname.slice('/__harness/api/'.length)
  if (endpoint === 'conversations') {
    calls.push({ endpoint, scope: url.searchParams.get('scope') })
    respond(res, { items: [{ id: 7, other: { id: 2, username: '测试联系人', avatar: null }, archivedAt: '2026-10-25T12:00:00Z', canSend: true, unreadCount: 0, lastMessageSeq: messages.at(-1)?.seq || 0, lastMessagePreview: messages.at(-1)?.content, lastMessageAt: messages.at(-1)?.createdAt }], nextCursor: null })
  } else if (endpoint === 'messages') {
    const before = Number(url.searchParams.get('beforeSeq'))
    const after = url.searchParams.has('afterSeq') ? Number(url.searchParams.get('afterSeq')) : undefined
    const mode = before ? 'older' : after !== undefined ? 'incremental' : 'initial'
    const limit = Number(url.searchParams.get('pageSize')) || 50
    const available = messages.filter(item => before ? item.seq < before : after !== undefined ? item.seq > after : true)
    const items = after !== undefined ? available.slice(0, limit) : available.slice(-limit)
    const snapshot = { items, page: { hasMoreBefore: Boolean(items.length && messages.some(item => item.seq < items[0].seq)), hasMoreAfter: after !== undefined && available.length > limit, oldestSeq: items[0]?.seq, newestSeq: items.at(-1)?.seq } }
    calls.push({ endpoint, mode, before, after })
    if (holdMode === mode) { held.push({ res, snapshot, mode }); holdMode = undefined }
    else respond(res, snapshot)
  } else if (['friends', 'requests', 'blocks'].includes(endpoint)) respond(res, [])
  else if (endpoint === 'privacy') respond(res, { allowExactUsernameDiscovery: false })
  else if (endpoint === 'unread') respond(res, { messageUnread: 0, pendingFriendRequests: 0, total: 0 })
  else { res.writeHead(404); res.end() }
  return true
}
