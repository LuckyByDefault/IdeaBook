import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { field, reject } from './storage.mjs'
import { fileURLToPath } from 'node:url'

const derive = promisify(scrypt)
const digest = (value) => createHash('sha256').update(value).digest()
const script = fileURLToPath(new URL('./mcp.mjs', import.meta.url))
const ttl = 100_000

// The stdio client can only enqueue a request. Only a password-authenticated
// owner can select notes and release a response on the original connection.
export function createAccess({ db, password, remote, port, notify, mcp }) {
  const pending = new Map()
  const policy = db.access()
  let attempts = []
  let changing = false
  const locked = () => Boolean(password || policy.verifier)
  const enabled = () => !remote && locked() && policy.enabled === true
  async function check(input) {
    attempts = attempts.filter((t) => Date.now() - t < 60_000)
    if (attempts.length >= 8) reject(429, '密码尝试次数过多，请一分钟后重试。')
    if (!locked() || typeof input !== 'string' || !input || input.length > 512) reject(401, '工作区密码错误。')
    const attempt = Date.now()
    attempts.push(attempt)
    const ok = password
      ? timingSafeEqual(digest(input), digest(password))
      : timingSafeEqual(
          await derive(input, Buffer.from(policy.salt, 'base64'), 64),
          Buffer.from(policy.verifier, 'base64'),
        )
    if (!ok) reject(401, '工作区密码错误。')
    const index = attempts.indexOf(attempt)
    if (index >= 0) attempts.splice(index, 1)
  }
  function close() {
    for (const { finish } of [...pending.values()]) finish({ error: '申请已取消。' })
  }
  const remembered = (token) =>
    !!(
      token &&
      !remote &&
      !password &&
      policy.device &&
      digest(token).toString('hex') === policy.device &&
      policy.until > Date.now()
    )
  function remember(token) {
    if (remote || password || !policy.verifier) return
    policy.device = token ? digest(token).toString('hex') : ''
    policy.until = token ? Date.now() + 365 * 86400000 : 0
    db.saveAccess(policy)
  }
  async function configure(body) {
    if (remote) reject(403, '仅支持本机配置。')
    if (changing) reject(409, '正在更新安全设置。')
    changing = true
    try {
      const update = { ...policy }
      if (locked() && body.next) await check(body.password)
      if (!locked() || body.next) {
        if (password) reject(400, '请在服务配置中修改 APP_PASSWORD。')
        if (typeof body.next !== 'string' || body.next.trim().length < 10 || body.next.length > 128)
          reject(400, '请设置 10～128 个字符的专用密码。')
        const salt = randomBytes(32)
        update.salt = salt.toString('base64')
        update.verifier = (await derive(body.next, salt, 64)).toString('base64')
      }
      update.enabled = body.enabled === true
      db.saveAccess(update)
      Object.assign(policy, update)
      close()
    } finally {
      changing = false
    }
  }
  function status() {
    if (remote) return { locked: locked() }
    return {
      locked: locked(),
      managedPassword: !!password,
      agentEnabled: enabled(),
      mcp: mcp ?? { command: process.execPath, args: [script, String(port)] },
      requests: [...pending.values()].map((r) => r.info),
    }
  }
  function request(body, res) {
    if (!enabled()) reject(403, '请在本机 IdeaBook 的「设置 → 本地授权」中启用接口。')
    if (pending.size >= 4) reject(429, '待授权请求过多，请稍后再试。')
    const info = {
      id: randomUUID(),
      client: field(body.client, 72, '客户端'),
      purpose: field(body.purpose, 400, '用途'),
      query: field(body.query ?? '', 120, '检索词', true),
      expires: Date.now() + ttl,
    }
    return new Promise((resolve) => {
      const finish = (result) => {
        if (!pending.delete(info.id)) return
        clearTimeout(timeout)
        notify()
        resolve(result)
      }
      const timeout = setTimeout(() => finish({ error: '申请超时，未授权。' }), ttl)
      pending.set(info.id, { info, finish })
      res.once('close', () => finish({ error: '客户端已断开。' }))
      notify()
    })
  }
  async function decide(body, active) {
    if (!enabled()) reject(403, '接口已关闭。')
    const current = pending.get(body.id)
    if (!current) reject(409, '申请已失效。')
    if (body.allow === false) return current.finish({ error: '未授权。' })
    const selection = body.notes
    if (body.allow !== true || !Array.isArray(selection) || !selection.length || selection.length > 50)
      reject(400, '请选择 1～50 篇笔记。')
    if (!active() || !enabled() || current !== pending.get(body.id) || Date.now() >= current.info.expires)
      reject(409, '申请已失效。')
    const notes = selection.map((item) => {
      const note = db.find(field(item.id, 64, '笔记编号'))
      if (!note || note.deleted || note.version !== item.version)
        reject(409, '笔记已经更改或移除，请重新核对。')
      // Never serialize the storage object, even when a client requests extra fields.
      return {
        title: note.title,
        content: note.content.replace(/!\[[^\]]*\]\(media-[\w-]+\)/g, '[本机附件已省略]'),
      }
    })
    current.finish({ notes })
  }
  return { locked, check, close, configure, status, request, decide, remember, remembered }
}
