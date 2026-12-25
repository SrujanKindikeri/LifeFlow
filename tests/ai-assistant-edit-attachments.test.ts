import { NextRequest } from 'next/server'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

let currentAuthUser: { userId: string; name: string; email: string; lifeFlowId: string } | null = null

vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentAuthUser) throw new Error('Unauthorized')
      return { ...currentAuthUser }
    }),
  }
})

vi.mock('@/lib/ai/agent-orchestrator', () => ({
  runCentralLifeFlowAgent: vi.fn(async () => ({
    answer: 'Mocked LifeFlow AI reply.',
    mode: 'ai_provider',
    providerConfigured: true,
    configurationMessage: '',
  })),
  confirmPendingAgentAction: vi.fn(async () => ({})),
}))

let mongoServer: MongoMemoryServer

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create()
  process.env.MONGODB_URI = mongoServer.getUri()
  process.env.SESSION_SECRET = 'test-secret-for-ai-attachments-32!!'
  const { connectDB } = await import('@/lib/db')
  await connectDB()
})

afterAll(async () => {
  const mongoose = (await import('mongoose')).default
  await mongoose.disconnect()
  await mongoServer.stop()
})

beforeEach(async () => {
  const mongoose = (await import('mongoose')).default
  const collections = mongoose.connection.collections
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({})
  }
})

describe('LifeFlow AI – Edit Sent Messages & File Attachments', () => {
  it('supports sending, editing user messages, rejecting cross-user/AI edits, and persisting across refresh', async () => {
    const User = (await import('@/models/User')).default
    const { GET, POST, PATCH } = await import('@/app/api/ai-assistant/route')

    const u1 = await User.create({ name: 'Alice', email: 'alice@example.com', passwordHash: 'h', emailVerified: true })
    const u2 = await User.create({ name: 'Bob', email: 'bob@example.com', passwordHash: 'h', emailVerified: true })

    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email, lifeFlowId: u1.publicId }

    // 1. Send normal text message
    const sendRes = await POST(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Original question text', period: 'monthly' }),
      }),
    )
    expect(sendRes.status).toBe(200)
    const sendBody = await sendRes.json()
    expect(sendBody.messages).toHaveLength(2)
    const userMsg = sendBody.messages.find((m: { role: string }) => m.role === 'user')
    const aiMsg = sendBody.messages.find((m: { role: string }) => m.role === 'assistant')
    expect(userMsg.content).toBe('Original question text')
    expect(userMsg.editedAt).toBeNull()

    // 2. Edit user message in-place
    const editRes = await PATCH(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: userMsg._id, content: 'Edited question text' }),
      }),
    )
    expect(editRes.status).toBe(200)
    const editBody = await editRes.json()
    expect(editBody.edited).toBe(true)
    expect(editBody.message._id).toBe(userMsg._id)
    expect(editBody.message.content).toBe('Edited question text')
    expect(editBody.message.editedAt).toBeTruthy()
    expect(editBody.messages).toHaveLength(2)

    // 3. Cannot edit AI response
    const aiEditRes = await PATCH(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: aiMsg._id, content: 'Tampered AI' }),
      }),
    )
    expect(aiEditRes.status).toBe(400)

    // 4. Refresh (GET) confirms edited message persists
    const refreshRes = await GET(
      new NextRequest(`http://localhost/api/ai-assistant?period=monthly&conversationId=${sendBody.conversationId}`),
    )
    expect(refreshRes.status).toBe(200)
    const refreshBody = await refreshRes.json()
    expect(refreshBody.messages[0].content).toBe('Edited question text')
    expect(refreshBody.messages[0].editedAt).toBeTruthy()

    // 5. Another user cannot edit u1's message
    currentAuthUser = { userId: String(u2._id), name: u2.name, email: u2.email, lifeFlowId: u2.publicId }
    const crossUserRes = await PATCH(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: userMsg._id, content: 'Hacked' }),
      }),
    )
    expect(crossUserRes.status).toBe(403)
  })

  it('supports image, PDF, and multi-file uploads, rejects invalid/oversized files, and enforces attachment ownership', async () => {
    const User = (await import('@/models/User')).default
    const { POST: uploadAttachments } = await import('@/app/api/ai-assistant/attachments/route')
    const { GET: downloadAttachment } = await import('@/app/api/ai-assistant/attachments/[id]/route')
    const { POST: sendMessage } = await import('@/app/api/ai-assistant/route')

    const u1 = await User.create({ name: 'Alice', email: 'alice2@example.com', passwordHash: 'h', emailVerified: true })
    const u2 = await User.create({ name: 'Bob', email: 'bob2@example.com', passwordHash: 'h', emailVerified: true })
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email, lifeFlowId: u1.publicId }

    // 1. Reject unsupported file extension
    const badFd = new FormData()
    badFd.append('files', new File([Buffer.from('MZ')], 'malware.exe', { type: 'application/x-msdownload' }))
    const badRes = await uploadAttachments(
      new NextRequest('http://localhost/api/ai-assistant/attachments', { method: 'POST', body: badFd }),
    )
    expect(badRes.status).toBe(400)

    // 2. Reject oversized file (> 10 MB)
    const bigFd = new FormData()
    bigFd.append('files', new File([Buffer.alloc(10 * 1024 * 1024 + 10)], 'huge.pdf', { type: 'application/pdf' }))
    const bigRes = await uploadAttachments(
      new NextRequest('http://localhost/api/ai-assistant/attachments', { method: 'POST', body: bigFd }),
    )
    expect(bigRes.status).toBe(413)

    // 3. Upload multiple valid attachments (PNG + PDF + TXT)
    const fd = new FormData()
    fd.append('files', new File([Buffer.from([0x89, 0x50, 0x4e, 0x47])], 'chart.png', { type: 'image/png' }))
    fd.append('files', new File([Buffer.from('%PDF-1.4\n%test')], 'report.pdf', { type: 'application/pdf' }))
    fd.append('files', new File([Buffer.from('hello notes')], 'notes.txt', { type: 'text/plain' }))

    const upRes = await uploadAttachments(
      new NextRequest('http://localhost/api/ai-assistant/attachments', { method: 'POST', body: fd }),
    )
    expect(upRes.status).toBe(201)
    const upBody = await upRes.json()
    expect(upBody.attachments).toHaveLength(3)

    // 4. Send message with attachments
    const msgRes = await sendMessage(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Please review these files',
          period: 'monthly',
          attachmentIds: upBody.attachments.map((a: { id: string }) => a.id),
        }),
      }),
    )
    expect(msgRes.status).toBe(200)
    const msgBody = await msgRes.json()
    const sentUserMsg = msgBody.messages.find((m: { role: string }) => m.role === 'user')
    expect(sentUserMsg.attachments).toHaveLength(3)

    // 5. Owner can download attachment
    const attId = upBody.attachments[1].id
    const dlRes = await downloadAttachment(
      new NextRequest(`http://localhost/api/ai-assistant/attachments/${attId}?download=1`),
      { params: Promise.resolve({ id: attId }) },
    )
    expect(dlRes.status).toBe(200)
    expect(dlRes.headers.get('Content-Type')).toBe('application/pdf')

    // 6. Unauthorized user cannot download u1's attachment
    currentAuthUser = { userId: String(u2._id), name: u2.name, email: u2.email, lifeFlowId: u2.publicId }
    const forbiddenRes = await downloadAttachment(
      new NextRequest(`http://localhost/api/ai-assistant/attachments/${attId}`),
      { params: Promise.resolve({ id: attId }) },
    )
    expect(forbiddenRes.status).toBe(403)
  })
})
