import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { chromium } from 'playwright-core'

const backend = createRequire(new URL('../Backend/package.json', import.meta.url))
const frontend = createRequire(new URL('../Frontend/package.json', import.meta.url))
const mongoose = backend('mongoose')
const express = backend('express')
const { io } = frontend('socket.io-client')
const root = fileURLToPath(new URL('../Frontend/', import.meta.url))

test('Baat Karo isolated regression', { timeout: 240000 }, async t => {
  const db = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } })
  const dist = await mkdtemp(join(tmpdir(), 'baat-karo-test-'))
  const server = createServer()
  const sockets = []
  let browser, realtime
  t.after(async () => {
    await browser?.close()
    for (const client of sockets) client.disconnect()
    await realtime?.close()
    server.close()
    await mongoose.disconnect()
    await db.stop()
    await rm(dist, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  Object.assign(process.env, {
    NODE_ENV: 'test', CLIENT_URL: origin, JWT_SECRET: randomUUID(), JWT_REFRESH_SECRET: randomUUID(),
    VITE_API_URL: origin + '/api/v1', VITE_SOCKET_URL: origin,
  })
  const { default: app } = await import('../Backend/src/app.js')
  const { initializeSocket } = await import('../Backend/src/config/socket.js')
  await mongoose.connect(db.getUri('baat_karo_regression'))
  await Promise.all(Object.values(mongoose.models).map(model => model.init()))
  server.on('request', app)
  realtime = app.locals.io = initializeSocket(server)
  const api = async (path, cookie = '', body, status = 200) => {
    const response = await fetch(origin + '/api/v1/' + path, {
      headers: { cookie, 'content-type': 'application/json' },
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    })
    assert.equal(response.status, status, path)
    const data = await response.json()
    return { ...data, cookie: response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') }
  }
  async function account(username) {
    const credentials = { username, email: username + '@example.test', password: randomUUID() }
    await api('auth/register', '', credentials, 201)
    const { cookie, user } = await api('auth/login', '', credentials)
    return { ...credentials, cookie, id: user._id }
  }
  const [a,b,c] = await Promise.all(['Alice','Bobby','Carol'].map(account))
  await t.test('browser origin checks cover REST, polling and direct WebSocket connections', async () => {
    const headers = { cookie: a.cookie, origin: 'https://untrusted.invalid' }
    const blocked = await fetch(origin + '/api/v1/auth/logout', { method: 'POST', headers })
    assert.equal(blocked.status, 403)
    const allowed = await fetch(origin + '/api/v1/auth/profile', { headers: { ...headers, origin } })
    assert.equal(allowed.status, 200)
    assert.equal(allowed.headers.get('access-control-allow-origin'), origin)
    for (const transport of ['polling', 'websocket']) {
      const client = io(origin, {
        transports: [transport], extraHeaders: headers, forceNew: true, reconnection: false,
      })
      try {
        const [error] = await once(client, 'connect_error', { signal: AbortSignal.timeout(5000) })
        assert.ok(error)
        assert.equal(client.connected, false)
      } finally {
        client.disconnect()
      }
    }
  })
  await t.test('invalid credential types and single-use refresh rotation across sessions', async () => {
    await api('auth/login', '', { email: [], password: 'invalid' }, 400)
    await api('auth/register', '', { username: {}, email: a.email, password: a.password }, 400)
    const second = await api('auth/login', '', { email: c.email, password: c.password })
    const rotated = await api('auth/refresh', c.cookie, {})
    await api('auth/refresh', c.cookie, {}, 401)
    await api('auth/refresh', second.cookie, {})
    await api('auth/logout', rotated.cookie, {})
    await api('auth/refresh', rotated.cookie, {}, 401)
  })
  const connect = async user => {
    const client = io(origin, { extraHeaders: { cookie: user.cookie }, forceNew: true })
    sockets.push(client)
    await once(client, 'connect', { signal: AbortSignal.timeout(6000) })
    return client
  }
  const ack = (client, event, data) => client.timeout(4000).emitWithAck(event, data)
  await t.test('socket expires with its access token and rejects a mismatched session', async () => {
    const mismatch = io(origin, {
      extraHeaders: { cookie: a.cookie }, auth: { accountId: b.id }, reconnection: false,
    })
    sockets.push(mismatch)
    const [error] = await once(mismatch, 'connect_error', { signal: AbortSignal.timeout(5000) })
    assert.equal(error.data.code, 'SESSION_REQUIRED')
    const previous = process.env.JWT_EXPIRES_IN
    try {
      process.env.JWT_EXPIRES_IN = '3s'
      const short = await api('auth/login', '', { email: c.email, password: c.password })
      const client = await connect(short)
      client.io.reconnection(false)
      await once(client, 'disconnect', { signal: AbortSignal.timeout(6000) })
      assert.equal(client.connected, false)
    } finally {
      if (previous === undefined) delete process.env.JWT_EXPIRES_IN
      else process.env.JWT_EXPIRES_IN = previous
    }
  })
  const { conversation: chat } = await api('conversations', a.cookie, { receiverId: b.id }, 201)
  const conversationId = chat._id
  const sender = await connect(a)
  const reader = await connect(b)
  const outsider = await connect(c)
  const inbox = async user => (await api('conversations', user.cookie)).conversations[0]
  await t.test('leaving while a join is pending does not reopen the room', async () => {
    const socket = realtime.sockets.sockets.get(sender.id)
    const joined = once(sender, 'conversation_joined', { signal: AbortSignal.timeout(5000) })
    sender.emit('join_conversation', conversationId)
    await joined
    assert.ok(socket.rooms.has(conversationId))
    const left = once(socket, 'leave_conversation', { signal: AbortSignal.timeout(5000) })
    sender.emit('join_conversation', conversationId)
    sender.emit('leave_conversation', conversationId)
    await left
    // A later membership query supplies a round trip through the same server.
    await api('messages/' + conversationId, a.cookie)
    assert.equal(socket.rooms.has(conversationId), false)
  })
  await t.test('search privacy, membership and request limits', async () => {
    await api('users/search?query=Al', '', undefined, 401)
    await api('users/search?query=A', c.cookie, undefined, 400)
    const result = await api('users/search?query=Al', c.cookie)
    assert.equal(result.users[0]._id, a.id)
    assert.equal(result.users[0].email, undefined)
    await api('messages/' + conversationId, c.cookie, undefined, 403)
    for (let n = 0; n < 118; n++) await api('users/search?query=zz', c.cookie)
    assert.equal((await api('users/search?query=zz', c.cookie, undefined, 429)).code, 'RATE_LIMITED')
  })
  await t.test('concurrent socket sends and HTTP replay, lost acknowledgement and recipient-only receipts', async () => {
    const draft = { conversationId, clientMessageId: randomUUID(), content: 'retry once' }
    sender.emit('send_message', draft) // Deliberately discard the first acknowledgement.
    const requests = Array.from({length: 8}, () => ack(sender, 'send_message', draft))
    const results = await Promise.all(requests)
    const id = results[0].data._id
    assert.ok(results.every(r => r.success && r.data._id === id))
    const rest = await api('messages', a.cookie, draft)
    assert.equal(rest.data._id, id)
    assert.deepEqual(rest.data.receipts, [{ user: b.id, deliveredAt: null, readAt: null }])
    assert.equal((await inbox(b)).unreadCount, 1)
    const payload = { conversationId, messageIds: [id] }
    assert.equal((await ack(outsider, 'mark_messages_read', payload)).success, false)
    assert.equal((await ack(outsider, 'message_delivered', id)).success, false)
    assert.ok((await ack(reader, 'message_delivered', id)).success)
    const read = once(sender, 'messages_read', { signal: AbortSignal.timeout(4000) })
    assert.ok((await ack(reader, 'mark_messages_read', payload)).success)
    assert.deepEqual((await read)[0].messageIds, [id])
    assert.equal((await inbox(b)).unreadCount, 0)
    assert.deepEqual((await ack(reader, 'mark_messages_read', payload)).messageIds, [])
  })

  await t.test('parallel HTTP and socket writes, pagination and a dropped read acknowledgement', async () => {
    await Promise.all(Array.from({ length: 21 }, async (_, i) => {
      const draft = { conversationId, clientMessageId: randomUUID(), content: 'parallel ' + i }
      const result = i % 2 ? await api('messages', a.cookie, draft, 201)
        : await ack(sender, 'send_message', draft)
      assert.equal(result.data.content, draft.content)
    }))
    const history = page => api('messages/' + conversationId + '?limit=20&page=' + page, a.cookie)
    const first = await history(1)
    const second = await history(2)
    const all = [...second.messages, ...first.messages]
    assert.equal(first.messages.length, 20)
    assert.equal(first.pagination.totalMessages, 22)
    const ids = all.map(m => m._id)
    assert.equal(new Set(ids).size, 22)
    const dates = all.map(m => m.createdAt)
    assert.deepEqual(dates, [...dates].sort())
    assert.equal((await inbox(b)).unreadCount, 21)
    assert.equal((await inbox(b)).lastMessage._id, ids.at(-1))

    const { createReceiptAckQueue } = await import('../Frontend/src/services/receiptAckQueue.js')
    let attempts = 0
    const retry = new Promise(resolve => {
      realtime.sockets.sockets.get(reader.id).use((packet, next) => {
        if (packet[0] === 'mark_messages_read') {
          const respond = packet.at(-1)
          packet[packet.length - 1] = ++attempts === 1 ? () => {} : result => {
            respond(result)
            resolve(result)
          }
        }
        next()
      })
    })
    const queue = createReceiptAckQueue({ timeoutMs: 350, retryDelayMs: 50 })
    queue.queueRead(reader, conversationId, ids)
    const result = await Promise.race([retry, new Promise((_, reject) =>
      setTimeout(() => reject(new Error('No retry')), 4000).unref())])
    assert.ok(result.success)
    assert.deepEqual(result.messageIds, [])
    assert.equal(attempts, 2)
    assert.equal((await inbox(b)).unreadCount, 0)
  })
  await t.test('concurrent member changes and sends keep recipient lists and unread counts consistent', async () => {
    const { conversation } = await api('conversations/groups', a.cookie,
      { name: 'Receipt checks', memberIds: [b.id], groupOwner: b.id }, 201)
    const id = conversation._id
    assert.equal(conversation.groupOwner, a.id)
    const path = origin + '/api/v1/conversations/groups/' + id
    const change = async (method, suffix = '/members/' + c.id) => {
      const response = await fetch(path + suffix, { method, headers: { cookie: a.cookie } })
      assert.equal(response.status, 200)
      return response.json()
    }
    const sendGroup = async content => {
      const result = await ack(sender, 'send_message', { conversationId: id, content, clientMessageId: randomUUID() })
      assert.ok(result.success)
      return result.data
    }
    const recipients = message => message.receipts.map(item => item.user).sort()
    const unread = async user => (await api('conversations', user.cookie)).conversations
      .find(item => item._id === id)?.unreadCount
    try {
      const original = await sendGroup('before joining')
      assert.deepEqual(recipients(original), [b.id])
      const added = await Promise.all([change('PUT'), change('PUT')])
      for (const result of added) assert.equal(result.conversation.participants.length, 3)
      assert.equal(await unread(c), 0)
      const shared = await sendGroup('shared')
      assert.deepEqual(recipients(shared), [b.id, c.id].sort())
      assert.equal(await unread(c), 1)
      const receipt = { conversationId: id, messageIds: [original._id, shared._id] }
      const read = await ack(outsider, 'mark_messages_read', receipt)
      assert.deepEqual(read.messageIds, [shared._id])
      assert.equal(await unread(c), 0)
      assert.equal(await unread(b), 2)
      await Promise.all([change('DELETE'), change('DELETE')])
      assert.deepEqual(recipients(await sendGroup('after removal')), [b.id])
      assert.equal(await unread(c), undefined)
      assert.equal((await ack(outsider, 'mark_messages_read', receipt)).success, false)
      await api('messages/' + id, c.cookie, undefined, 403)
    } finally {
      await change('DELETE', '')
    }
  })
  await t.test('attachment retries, transfer of ownership and revocation after leaving', async () => {
    const { conversation: group } = await api('conversations/groups', a.cookie, { name: 'Uploads', memberIds: [b.id] }, 201)
    const path = origin + '/api/v1/conversations/groups/' + group._id
    const request = (user, method, suffix = '') => fetch(path + suffix, { headers: { cookie: user.cookie }, method })
    const form = new FormData()
    form.append('conversationId', group._id)
    form.append('clientMessageId', randomUUID())
    form.append('attachment', new Blob(['hello']), 'test.txt')
    const upload = () => fetch(origin + '/api/v1/messages/attachments', { method: 'POST', headers: { cookie: a.cookie }, body: form })
    const first = await upload()
    assert.equal(first.status, 201)
    const { data } = await first.json()
    assert.equal(data.attachmentBytes, undefined)
    assert.equal((await (await upload()).json()).data._id, data._id)
    form.set('attachment', new Blob(['changed']), 'test.txt')
    assert.equal((await upload()).status, 409)
    const download = () => fetch(origin + '/api/v1/messages/attachments/' + data._id, { headers: { cookie: a.cookie } })
    assert.equal(await (await download()).text(), 'hello')
    assert.equal((await request(a, 'DELETE', '/membership')).status, 403)
    assert.equal((await request(a, 'PUT', '/owner/' + c.id)).status, 400)
    assert.equal((await request(a, 'PUT', '/owner/' + b.id)).status, 200)
    assert.equal((await request(a, 'DELETE')).status, 403)
    assert.equal((await request(a, 'DELETE', '/membership')).status, 200)
    assert.equal((await download()).status, 404)
    assert.equal((await request(b, 'DELETE')).status, 200)
  })
  await t.test('burst of 60 concurrent socket sends persists exactly once per key', async () => {
    const { conversation: group } = await api('conversations/groups', b.cookie, { name: 'Load', memberIds: [a.id] }, 201)
    const drafts = Array.from({ length: 30 }, (_, i) => ({
      conversationId: group._id, content: 'burst ' + i, clientMessageId: randomUUID(),
    }))
    const responses = await Promise.all([...drafts, ...drafts].map(d => reader.timeout(20000).emitWithAck('send_message', d)))
    assert.ok(responses.every(r => r.success))
    assert.equal(new Set(responses.map(r => r.data._id)).size, 30)
    assert.equal(await mongoose.models.Message.countDocuments({ conversation: group._id }), 30)
    assert.equal((await fetch(origin + '/api/v1/conversations/groups/' + group._id,
      { method: 'DELETE', headers: { cookie: b.cookie } })).status, 200)
  })
  for (const client of sockets) client.disconnect()

  const { conversation: other } = await api('conversations', a.cookie, { receiverId: c.id }, 201)
  await api('messages', c.cookie, {
    conversationId: other._id, content: 'different chat', clientMessageId: randomUUID(),
  }, 201)
  const { build } = await import(pathToFileURL(frontend.resolve('vite')))
  const cwd = process.cwd()
  try {
    process.chdir(root)
    await build({ root, envFile: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true } })
  } finally {
    process.chdir(cwd)
  }
  app.use(express.static(dist))
  app.get(['/app', '/login', '/app/settings', '/app/developer'], (_, res) => res.sendFile(join(dist, 'index.html')))
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  async function signIn(page, user) {
    await page.locator('[name=email]').fill(user.email)
    await page.locator('[name=password]').fill(user.password)
    await page.locator('button[type=submit]').click()
    await page.waitForURL('**/app')
  }
  async function login(user, width) {
    const context = await browser.newContext({ viewport: { width, height: 780 } })
    context.setDefaultTimeout(12000)
    const page = await context.newPage()
    await page.goto(origin + '/login')
    await signIn(page, user)
    return page
  }
  const [alice, bob] = await Promise.all([login(a, 1280), login(b, 375)])
  const chatButton = (page, name) => page.getByRole('button', { name })
  const input = page => page.locator('[enterkeyhint=send]')
  const bubble = (page, text) => page.locator('[data-message-id]').filter({ hasText: text })
  const send = async (page, text) => {
    await input(page).fill(text)
    await input(page).press('Enter')
  }
  const clients = user => [...realtime.sockets.sockets.values()].filter(s => String(s.userId) === user.id)
  const waitForCount = async (user, count) => {
    for (let i = 0; i < 200; i++) {
      if (clients(user).length === count) return
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    assert.equal(clients(user).length, count)
  }

  await t.test('two logins, multi-tab presence and browser history pagination', async () => {
    await chatButton(alice, /Bobby/i).click()
    await alice.getByText('ONLINE', { exact: true }).waitFor()
    await waitForCount(b, 1)
    for (let attempt = 0; attempt < 3; attempt++) {
      const tab = await bob.context().newPage()
      const connected = once(realtime, 'connection', { signal: AbortSignal.timeout(10000) })
      await tab.goto(origin + '/app', { waitUntil: 'commit' })
      const [socket] = await connected
      assert.equal(String(socket.userId), b.id)
      assert.equal(socket.conn.transport.name, 'websocket')
      await tab.close()
      await waitForCount(b, 1)
    }
    await alice.getByText('ONLINE', { exact: true }).waitFor()
    await alice.getByText('LOAD OLDER MESSAGES').click()
    await bubble(alice, 'retry once').waitFor()
    assert.equal(await alice.locator('[data-message-id]').count(), 22)
  })
  await t.test('delivered while outside chat, visible read, blue ticks and typing', async () => {
    await send(alice, 'browser receipt')
    const sent = bubble(alice, 'browser receipt')
    await sent.locator('[aria-label=Delivered]').waitFor()
    await bob.locator('[aria-label="1 unread messages"]').waitFor()
    assert.equal((await inbox(b)).unreadCount, 1)
    await bob.bringToFront()
    await chatButton(bob, /Alice/i).click()
    await sent.locator('[aria-label=Read].text-blue-700').waitFor()
    assert.equal(await sent.count(), 1)
    assert.equal((await inbox(b)).unreadCount, 0)
    await input(bob).fill('typing check')
    const typing = alice.getByRole('status').filter({ hasText: /typing/i })
    await typing.waitFor()
    await input(bob).press('Enter')
    await typing.waitFor({ state: 'hidden' })
    await bubble(alice, 'typing check').waitFor()
  })
  await t.test('transport loss, automatic reconnect and one copy after recovery', async () => {
    const reconnect = once(realtime, 'connection', { signal: AbortSignal.timeout(8000) })
    clients(a)[0].conn.close()
    assert.equal(String((await reconnect)[0].userId), a.id)
    await send(alice, 'after reconnect')
    await bubble(bob, 'after reconnect').waitFor()
    assert.equal(await bubble(alice, 'after reconnect').count(), 1)
  })
  await t.test('switching conversations isolates history and preserves read status', async () => {
    await chatButton(alice, /Carol/i).click()
    await bubble(alice, 'different chat').waitFor()
    assert.equal(await bubble(alice, 'browser receipt').count(), 0)
    await chatButton(alice, /Bobby/i).click()
    await bubble(alice, 'browser receipt').locator('[aria-label=Read]').waitFor()
    assert.equal(await bubble(alice, 'different chat').count(), 0)
  })
  await t.test('missing access cookie refreshes on reconnect and a trimmed send clears the draft', async () => {
    await alice.context().clearCookies({ name: 'accessToken' })
    const reconnect = once(realtime, 'connection', { signal: AbortSignal.timeout(12000) })
    clients(a)[0].conn.close()
    assert.equal(String((await reconnect)[0].userId), a.id)
    await send(alice, '  recovered session  ')
    await bubble(bob, 'recovered session').waitFor()
    await alice.waitForFunction(() => document.querySelector('[enterkeyhint=send]')?.value === '')
    assert.equal(await bubble(alice, 'recovered session').count(), 1)
  })
  await t.test('owner creates a group, adds and removes people, then deletes group history', async () => {
    const groups = 'conversations/groups'
    await api(groups, a.cookie, { name: ' ', memberIds: [b.id] }, 400)
    await api(groups, a.cookie, { name: 'Invalid', memberIds: [b.id, b.id] }, 400)
    await api(groups, a.cookie, { name: 'Invalid', memberIds: [a.id] }, 400)
    const click = async (page, name) => page.getByRole('button', { name, exact: true }).click()
    const choose = async name => {
      await alice.getByRole('dialog').getByRole('searchbox').fill(name)
      await click(alice, 'Add ' + name)
    }
    await click(alice, 'New group')
    await alice.getByLabel('Group name').fill('Test crew')
    await choose('Bobby')
    await click(alice, 'Create group')
    await alice.getByRole('heading', { name: 'Test crew', exact: true, level: 2 }).waitFor()
    const group = (await inbox(a))
    assert.equal(group.groupName, 'Test crew')
    assert.equal(group.groupOwner, a.id)
    assert.equal(group.participants.length, 2)
    const path = origin + '/api/v1/' + groups + '/' + group._id
    const request = (url, user, method) => fetch(url, { method, headers: { cookie: user.cookie } })
    assert.equal((await request(path, b, 'DELETE')).status, 403)
    assert.equal((await request(path + '/members/' + c.id, b, 'PUT')).status, 403)
    assert.equal((await request(path + '/members/' + a.id, a, 'DELETE')).status, 400)
    assert.equal((await request(path.replace(group._id, conversationId), a, 'DELETE')).status, 403)
    const direct = await api('conversations', a.cookie, { receiverId: b.id })
    assert.equal(direct.conversation._id, conversationId)
    await api('messages/' + group._id, c.cookie, undefined, 403)
    await click(alice, 'Group members')
    await choose('Carol')
    await alice.getByRole('button', { name: 'Remove Carol' }).waitFor()
    await click(alice, 'Close')
    await send(alice, 'message for the crew')
    await bubble(alice, 'message for the crew').waitFor()
    const history = await api('messages/' + group._id, c.cookie)
    assert.deepEqual(history.messages[0].receipts.map(r => r.user).sort(), [b.id, c.id].sort())
    await click(bob, 'Back to conversations')
    await chatButton(bob, /Test crew/).click()
    await bubble(bob, 'message for the crew').waitFor()
    await click(bob, 'Group members')
    assert.equal(await bob.getByText('Delete group').count(), 0)
    await click(bob, 'Close')
    await click(alice, 'Group members')
    await click(alice, 'Remove Bobby')
    await click(alice, 'Confirm removal')
    await bubble(bob, 'message for the crew').waitFor({ state: 'detached' })
    assert.equal(clients(b)[0].rooms.has(group._id), false)
    await api('messages/' + group._id, b.cookie, undefined, 403)
    await api('messages', b.cookie, { conversationId: group._id, content: 'removed' }, 403)
    const removed = await connect(b)
    assert.equal((await ack(removed, 'send_message', { conversationId: group._id, content: 'removed' })).success, false)
    assert.equal((await ack(removed, 'mark_messages_read', {
      conversationId: group._id, messageIds: [history.messages[0]._id],
    })).success, false)
    removed.disconnect()
    await click(alice, 'Close')
    // Repeat with a disconnected reader who misses the removal event.
    {
      await click(alice, 'Group members')
      await choose('Bobby')
      await alice.getByRole('button', { name: 'Remove Bobby' }).waitFor()
      await chatButton(bob, /Test crew/).click()
      await bubble(bob, 'message for the crew').waitFor()
      await bob.context().setOffline(true)
      try {
        for (const client of clients(b)) client.conn.close()
        await waitForCount(b, 0)
        await click(alice, 'Remove Bobby')
        await click(alice, 'Confirm removal')
        await alice.getByRole('button', { name: 'Remove Bobby' }).waitFor({ state: 'detached' })
      } finally {
        await bob.context().setOffline(false)
      }
      await waitForCount(b, 1)
      await bubble(bob, 'message for the crew').waitFor({ state: 'detached' })
    }
    await click(alice, 'Delete group')
    await click(alice, 'Delete permanently')
    await alice.getByRole('dialog').waitFor({ state: 'detached' })
    await api('messages/' + group._id, a.cookie, undefined, 404)
    await waitForCount(b, 1)
    assert.equal(await mongoose.models.Message.countDocuments({ conversation: group._id }), 0)
    await chatButton(alice, /Bobby/i).click()
    await chatButton(bob, /Alice/i).click()
    await bubble(bob, 'recovered session').waitFor()
  })
  await t.test('emoji and text file arrive together and the recipient can download', async () => {
    await alice.getByRole('button', { name: 'Emoji', exact: true }).click()
    await alice.getByRole('button', { name: '🚀' }).click()
    await alice.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
    await alice.getByRole('button', { name: 'Send message' }).click()
    const received = bubble(bob, 'notes.txt')
    await received.getByText('🚀').waitFor()
    const download = bob.waitForEvent('download')
    await received.getByRole('button').click()
    assert.equal((await download).suggestedFilename(), 'notes.txt')
  })
  await t.test('composer stays within the viewport and last tab closes presence', async () => {
    for (const width of [320, 360, 375, 390, 414, 430, 768, 1024, 1280, 1440]) {
      await bob.setViewportSize({ width, height: 780 })
      const box = await input(bob).boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 780, String(width))
      assert.ok(await bob.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width))
    }
    await bob.close()
    await alice.getByText('OFFLINE', { exact: true }).waitFor()
  })
  await t.test('logout and login in the same page isolate private chat history', async () => {
    await alice.getByTitle('Logout').click()
    await alice.waitForURL('**/login')
    await signIn(alice, c)
    await chatButton(alice, /Alice/i).waitFor()
    assert.equal(await chatButton(alice, /Bobby/i).count(), 0)
    assert.equal(await alice.locator('[data-message-id]').count(), 0)
    await chatButton(alice, /Alice/i).click()
    await bubble(alice, 'different chat').waitFor()
    assert.equal(await bubble(alice, 'browser receipt').count(), 0)
  })
  await t.test('profile changes persist and developer navigation works on a narrow screen', async () => {
    await alice.setViewportSize({ width: 320, height: 760 })
    const link = name => alice.getByRole('link', { name, exact: true })
    await link('Settings').click()
    await alice.getByLabel(/Username/).fill('Alice')
    await chatButton(alice, /Save changes/).click()
    await alice.getByText('Username already exists').waitFor()
    await alice.locator('input[type=file]').setInputFiles({
      name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('not a valid image'),
    })
    await alice.getByText('Invalid JPEG, PNG or WebP upload').waitFor()
    await alice.reload()
    await alice.getByLabel(/Username/).waitFor()
    assert.equal(await alice.getByLabel(/Username/).inputValue(), 'Carol')
    await alice.getByLabel(/Username/).fill('CarolUpdated')
    await chatButton(alice, /Save changes/).click()
    await alice.getByText('Profile saved.').waitFor()
    await alice.reload()
    await alice.getByLabel(/Username/).waitFor()
    assert.equal(await alice.getByLabel(/Username/).inputValue(), 'CarolUpdated')
    await link('Developer').click()
    const portrait = alice.getByAltText('Tanish Kumar')
    await portrait.evaluate(img => img.decode())
    assert.ok(await portrait.evaluate(img => img.naturalWidth > 0))
    await alice.getByRole('heading', { name: /Tanish Kumar/ }).waitFor()
    await link('View repository').waitFor()
    if (process.env.BAAT_KARO_PREVIEW) await alice.screenshot({ path: process.env.BAAT_KARO_PREVIEW })
    assert.ok(await alice.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await link('Inbox').click()
    await chatButton(alice, /Alice/i).waitFor()
  })
})
