import { execFile } from 'node:child_process'
import { createAccess } from './access.mjs'
import { credentials, windowsVault } from './credentials.mjs'
import { chatgptConnection } from './chatgpt.mjs'
import { codexChat, codexModel, findCodex } from './codex.mjs'
import { dailyService } from './daily.mjs'
import { githubClient } from './github.mjs'
import { catalogFile, repositoryLibrary } from './catalog.mjs'
import { webResearch, engines, searchWeb } from './research.mjs'
import { findKimiCode, kimiCodeChat, kimiChat, kimiModels } from './kimi.mjs'
import { createServer } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openNotebook, field, reject } from './storage.mjs'
import { readFile } from 'node:fs/promises'
import { temporary, media } from './media.mjs'
import { organize, models, answer, article, chat } from './deepseek.mjs'

const sessionLifetime = 7 * 86400000
export const workspaceId = (dir) => createHash('sha256').update(resolve(dir).toLowerCase()).digest('hex')
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml',
}

async function readBody(req, max = 128 * 1024 * 1024) {
  if (req.headers['content-type'] !== 'application/json') reject(415, '仅接受 JSON 请求。')
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > max) reject(413, '内容过长，请分段处理。')
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  reject(400, '请求格式有误。')
}

export async function createNotebookServer(env, dev = false, provider = fetch, adapters = {}) {
  const host = env.HOST || '127.0.0.1'
  const port = Number(env.PORT || 3210)
  const password = env.APP_PASSWORD || ''
  const origin = env.APP_ORIGIN && new URL(env.APP_ORIGIN)
  const remote = Boolean(origin) || !['localhost', '127.0.0.1'].includes(host)
  if (remote && (dev || password.length < 12 || origin?.protocol !== 'https:')) {
    throw Error('对外服务须使用生产模式，设置 HTTPS 的 APP_ORIGIN 和至少 12 位的 APP_PASSWORD。')
  }
  const model = env.DEEPSEEK_MODEL || models[0]
  if (!models.includes(model)) throw Error('请检查 DEEPSEEK_MODEL。')
  const directory = resolve(env.DATA_DIR || 'data')
  mkdirSync(directory, { recursive: true })
  const db = openNotebook(join(directory, 'ideabook.sqlite'))
  const sessions = new Map()
  let revision = 0
  const streams = new Map()
  const epoch = randomBytes(8).toString('hex')
  const tag = () => epoch + '-' + revision
  const notify = () => {
    revision++
    for (const [stream, owner] of streams)
      if (sessions.has(owner.token) && !stream.writableEnded && !stream.destroyed)
        stream.write('data: ' + tag() + '\n\n')
  }
  const access = createAccess({ db, password, remote, port, notify, mcp: adapters.mcp })
  const local = !remote && !dev
  let offline = db.offline()
  let network = new AbortController()
  const requireNetwork = () => {
    if (offline) reject(403, '已启用仅本机模式。需要联网时请在「设置 → 数据」中关闭。')
  }
  const vault = await credentials(
    local && (adapters.vault ?? (process.platform === 'win32' && windowsVault(directory))),
  )
  const codex = local && (adapters.codex ?? env.CODEX_BIN ?? (await findCodex()))
  const kimiVault = await credentials(
    local &&
      (adapters.kimiVault ??
        (adapters.vault === undefined && process.platform === 'win32' && windowsVault(directory, 'Kimi'))),
  )
  const kimiCode = local && (adapters.kimiCode ?? findKimiCode(env.KIMI_CODE_BIN))
  const gpt = chatgptConnection({
    requireNetwork,
    port,
    request: provider === fetch ? undefined : provider,
    notify,
    profileDir: adapters.profileDir,
  })
  function settingsFor(session, signal, gptModel) {
    return {
      signal,
      request: provider,
      key: session.key || vault.key() || env.DEEPSEEK_API_KEY,
      model: session.model,
      kimiKey: session.kimiKey || kimiVault.key() || env.MOONSHOT_API_KEY,
      kimiModel: session.kimiModel,
      kimiCode,
      kimiExecute: adapters.kimiExecute,
      gptModel: gptModel
        ? session.gpt?.models?.find((x) => x.id === gptModel)?.id
        : session.gpt?.models?.[0]?.id,
    }
  }
  function requireEngine(engine, ctx) {
    requireNetwork()
    if (!engines.includes(engine) || (!local && engine !== 'deepseek'))
      reject(400, '此模型连接不可用，请在本机设置中检查。')
    if (engine === 'chatgpt' && !ctx.gptModel) reject(400, '请先连接 ChatGPT。')
    if (engine === 'codex' && !codex) reject(400, '请先安装并登录本机 Codex。')
    if (engine === 'kimicode' && !kimiCode) reject(400, '请先安装并登录本机 Kimi Code CLI。')
    if (engine === 'kimi' && !ctx.kimiKey) reject(400, '请先配置 Kimi API Key。')
    if (engine === 'deepseek' && !ctx.key) reject(400, '请先配置 DeepSeek API Key。')
  }
  function generator(session, engine, ctx, codexSlug) {
    requireEngine(engine, ctx)
    const { signal, gptModel } = ctx
    switch (engine) {
      case 'codex':
        return (system, info, images) =>
          codexChat(codex, system, info, images, signal, adapters.execute, codexSlug)
      case 'chatgpt':
        return (system, info, images) => gpt.chat(session, gptModel, system, info, images, signal)
      case 'kimicode':
        return (system, info, images) => kimiCodeChat(ctx, system, info, images)
      case 'kimi':
        return (system, info, images) => kimiChat(ctx, system, info, images)
      case 'deepseek':
        return async (system, info, images) =>
          JSON.stringify(
            await chat({ key: ctx.key, model: ctx.model, signal, request: provider }, system, info, images),
          )
    }
  }
  function searchContext(session, ctx, model) {
    return {
      ...ctx,
      bin: codex,
      execute: adapters.execute,
      model,
      gptSearch: (system, info) => gpt.chat(session, ctx.gptModel, system, info, [], ctx.signal, true),
    }
  }
  const canBackup = !!(env.NUTSTORE_EMAIL && env.NUTSTORE_PASSWORD)
  const github = local && (adapters.github ?? githubClient())
  const catalog =
    local && repositoryLibrary(catalogFile(adapters.profileDir || directory, workspaceId(directory)), github)
  const daily =
    local &&
    dailyService({
      db,
      notify,
      github,
      research(session, model, signal, service) {
        const ctx = settingsFor(session, signal)
        requireEngine(service, ctx)
        return adapters.research || webResearch(searchContext(session, ctx, model))
      },
      initial: adapters.enableDaily === true,
      onReady: adapters.onIdea,
      clock: adapters.clock,
      sessionFor(engine) {
        if (offline) return
        const active = [...streams.values()].filter(
          (s) => sessions.get(s.token) === s && s.expires > Date.now(),
        )
        return (engine === 'chatgpt' && active.find((s) => s.gpt)) || active[0]
      },
      async context(session, engine, signal) {
        requireNetwork()
        const ctx = settingsFor(session, signal)
        const model =
          engine === 'codex'
            ? await (adapters.codexModel ?? codexModel)(codex, signal)
            : { kimi: ctx.kimiModel, kimicode: 'CLI 默认模型', chatgpt: ctx.gptModel, deepseek: ctx.model }[
                engine
              ]
        return { model, generate: generator(session, engine, ctx, model) }
      },
    })
  let uploading = false
  const copy = () =>
    temporary(async (path) => {
      const file = join(path, 'snapshot.sqlite')
      await db.backup(file)
      return readFile(file)
    })
  async function upload() {
    requireNetwork()
    const guard = network.signal
    if (!canBackup || uploading) reject(409, '尚未配置坚果云，或已有备份任务。')
    uploading = true
    try {
      const token = Buffer.from(env.NUTSTORE_EMAIL + ':' + env.NUTSTORE_PASSWORD).toString('base64')
      const body = await copy()
      guard.throwIfAborted()
      const file = 'IdeaBook-' + new Date().getDay() + '.sqlite'
      const res = await provider('https://dav.jianguoyun.com/dav/' + file, {
        method: 'PUT',
        headers: { Authorization: 'Basic ' + token },
        body,
        redirect: 'error',
        signal: AbortSignal.any([guard, AbortSignal.timeout(180000)]),
      })
      if (!res.ok) reject(502, '网盘备份失败，请检查应用密码和剩余流量。')
      db.setBackupTime(Date.now())
      revision++
    } catch (e) {
      if (e.status) throw e
      reject(502, '暂时无法连接坚果云。')
    } finally {
      uploading = false
    }
  }
  const ticker = setInterval(() => {
    for (const [response, session] of streams) {
      if (!sessions.has(session.token) || Date.now() >= session.expires) response.end()
      else response.write(': ping\n\n')
    }
    const p = db.preferences()
    if (
      !offline &&
      p.backup &&
      canBackup &&
      !uploading &&
      Date.now() - (p.backupAt || 0) > 86400000 &&
      Date.now() - lastAttempt > 3600000
    ) {
      lastAttempt = Date.now()
      upload().catch((e) => console.error(e.message))
    }
  }, 25000)
  let lastAttempt = 0
  ticker.unref()
  const server = createServer(handle)
  const vite = dev
    ? await (
        await import('vite')
      ).createServer({
        server: { middlewareMode: true, hmr: { server } },
        appType: 'spa',
      })
    : null

  server.on('close', () => {
    clearInterval(ticker)
    if (daily) daily.close()
    network.abort()
    if (catalog) catalog.close()
    access.close()
    gpt.close()
    db.close()
    void vite?.close()
  })

  function cookie(res, token, remember) {
    res.setHeader(
      'Set-Cookie',
      `ideabook=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${remember ? 31536000 : 604800}${remote ? '; Secure' : ''}`,
    )
  }

  function sessionFor(req, res, create, fresh = false) {
    const sid = req.headers.cookie?.match(/(?:^|;\s*)ideabook=([a-f0-9]{64})(?:;|$)/)?.[1]
    for (const [token, info] of sessions) {
      if (info.expires <= Date.now()) sessions.delete(token)
    }
    if (!fresh && sessions.has(sid)) return sessions.get(sid)
    const known = !fresh && access.remembered(sid)
    if (!create && !known) reject(401, '请登录个人笔记库。')
    const token = known ? sid : randomBytes(32).toString('hex')
    const session = {
      token,
      model,
      key: '',
      kimiKey: '',
      kimiModel: kimiModels.includes(env.KIMI_MODEL) ? env.KIMI_MODEL : kimiModels[0],
      expires: Date.now() + sessionLifetime,
    }
    sessions.set(token, session)
    if (!known) cookie(res, token, false)
    return session
  }

  async function handle(req, res) {
    const send = (value, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
    }
    try {
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('X-Frame-Options', 'DENY')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader('Cache-Control', 'no-store')
      if (!dev)
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'self'; img-src 'self' data: blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
        )
      const allowedHosts = remote ? [origin.host] : [`127.0.0.1:${port}`, `localhost:${port}`]
      if (!allowedHosts.includes(req.headers.host)) reject(403, '请使用配置的服务地址。')
      const expected = origin?.origin || 'http://' + req.headers.host
      if (req.headers.origin && req.headers.origin !== expected) reject(403, '来源不匹配。')
      const path = req.url.split('?')[0]
      if (
        local &&
        path === '/api/desktop' &&
        req.method === 'GET' &&
        !req.headers.origin &&
        !req.headers['sec-fetch-site']
      )
        return send({ application: 'IdeaBook', workspace: workspaceId(directory), protocol: 1 })
      if (path === '/auth/callback' && local && req.method === 'GET') {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        try {
          requireNetwork()
          await gpt.callback(
            new URL(req.url, expected),
            (s) => sessions.get(s.token) === s && s.expires > Date.now(),
          )
          return res.end('已连接 ChatGPT。可以关闭此页，回到 IdeaBook 选择模型。')
        } catch (e) {
          res.statusCode = 400
          return res.end(e.status ? e.message : 'ChatGPT 授权校验失败，请回到 IdeaBook 重试。')
        }
      }
      if (!path.startsWith('/api/')) {
        if (vite) return vite.middlewares(req, res)
        if (req.method !== 'GET' || !/^\/(?:index\.html|mark\.svg|assets\/[\w.-]+)?$/.test(path))
          reject(404, '未找到资源。')
        const file = path === '/' ? '/index.html' : path
        let buffer
        try {
          buffer = readFileSync(new URL('../dist' + file, import.meta.url))
        } catch {
          reject(404, '缺少前端文件，请先运行 npm run build。')
        }
        res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream')
        return res.end(buffer)
      }
      if (req.headers['sec-fetch-site'] === 'cross-site') reject(403, '请从笔记应用访问。')
      const post = req.method === 'POST'
      if (
        !post &&
        (req.method !== 'GET' ||
          !/^\/api\/(state|events|backup|asset\/[a-f0-9]{64}|history\/[\w-]+)$/.test(path))
      )
        reject(405, '不支持此方法。')
      if (path === '/api/agent/request') {
        if (
          !post ||
          !local ||
          !['127.0.0.1', '::1'].includes(req.socket.remoteAddress) ||
          req.headers['x-ideabook'] !== 'local-mcp' ||
          req.headers.origin ||
          req.headers.cookie ||
          req.headers['sec-fetch-site']
        )
          reject(403, '仅接受本机客户端申请。')
        const response = await access.request(await readBody(req, 4096), res)
        if (!res.destroyed) send(response)
        return
      }
      const login = path === '/api/login'
      let session = login ? null : sessionFor(req, res, !access.locked())
      const body = post && path !== '/api/media' ? await readBody(req) : {}
      if (login) {
        await access.check(body.password)
        session = sessionFor(req, res, true, true)
        if (!password && !remote) {
          access.remember(session.token)
          cookie(res, session.token, true)
        }
      }
      const active = () => sessions.has(session.token) && Date.now() < session.expires
      if (!active()) reject(401, '请重新登录。')
      const status = () => ({
        session: Boolean(session.key),
        configured: Boolean(session.key || vault.key() || env.DEEPSEEK_API_KEY),
        ...vault.status(),
        envKey: !!env.DEEPSEEK_API_KEY,
        local,
        offline,
        codex: !!codex,
        ...(local
          ? {
              kimiCode: !!kimiCode,
              catalog: catalog.status(),
              kimiModel: session.kimiModel,
              kimiConfigured: !!(session.kimiKey || kimiVault.key() || env.MOONSHOT_API_KEY),
              kimiSession: !!session.kimiKey,
              kimiSaved: kimiVault.status().savedKey,
              kimiCanSave: kimiVault.status().canSave,
            }
          : {}),
        daily: daily ? daily.status() : undefined,
        chatgpt: session.gpt?.models || [],
        chatgptError: session.gptError,
        model: session.model,
        ...access.status(),
        remote,
        canBackup,
      })
      const state = (id) => ({
        ...db.snapshot(),
        ideas: daily ? db.daily.history() : [],
        settings: status(),
        revision: tag(),
        id,
      })
      if (!post && path === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
        streams.set(res, session)
        if (daily) void daily.check()
        res.on('close', () => streams.delete(res))
        res.write('data: ' + tag() + '\n\n')
        return
      }
      if (path.startsWith('/api/asset/')) {
        const a = db.asset(path.split('/').pop())
        if (!a) reject(404, '附件不存在。')
        res.setHeader('Content-Type', a.mime)
        const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
        res.setHeader('Accept-Ranges', 'bytes')
        if (range) {
          const start = Number(range[1]),
            end = Math.min(Number(range[2] || Infinity), a.bytes.length - 1)
          if (end < start) reject(416, '无效范围')
          res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${a.bytes.length}` })
          return res.end(a.bytes.subarray(start, end + 1))
        }
        return res.end(a.bytes)
      }
      if (path.startsWith('/api/history/')) return send(db.history(path.split('/').pop()))
      if (path === '/api/backup' && !post) {
        res.setHeader('Content-Type', 'application/octet-stream')
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="IdeaBook-' + new Date().toISOString().slice(0, 10) + '.sqlite"',
        )
        return res.end(await copy())
      }
      if (path === '/api/upload' && post) {
        await upload()
        return send(state())
      }
      if (path === '/api/state') {
        if (req.headers['if-none-match'] === tag()) return send({ unchanged: true, settings: status() })
        return send(state())
      }
      if (path === '/api/login') return send(state())
      if (local && post && path === '/api/offline') {
        if (typeof body.enabled !== 'boolean') reject(400, '请选择联网方式。')
        db.setOffline(body.enabled)
        offline = body.enabled
        if (offline) {
          network.abort()
          network = new AbortController()
          daily.cancel()
        }
        notify()
        return send(state())
      }
      if (local && post && path === '/api/github') {
        if (body.action === 'local') return send(catalog.listing())
        if (body.action === 'preview') return send(catalog.preview(body.name))
        if (body.action === 'lookup') return send(catalog.lookup(session, body.query, body.scope))
        if (body.action === 'forget') {
          delete session.review
          return send({ ok: true })
        }
        if (body.action === 'clear') {
          if (body.confirm !== true) reject(400, '请确认清除本机仓库副本。')
          const result = catalog.clear()
          for (const s of sessions.values()) delete s.review
          notify()
          return send(result)
        }
        requireNetwork()
        const controller = new AbortController()
        res.once('close', () => controller.abort())
        const signal = AbortSignal.any([controller.signal, network.signal])
        const data = body.action === 'sync' ? await catalog.sync(signal) : await github.request(body, signal)
        if (body.action === 'sync') notify()
        if (!active()) reject(401, '请重新登录。')
        return send(data)
      }
      if (daily && post && path === '/api/daily') {
        if (body.action === 'configure') {
          daily.configure(body)
          void daily.check()
        } else if (body.action === 'generate') {
          requireNetwork()
          await daily.run(session)
        } else if (body.action === 'read') {
          db.daily.read(field(body.day, 10, '日期'))
          notify()
        } else reject(400, '未知的灵感操作。')
        if (!active()) reject(401, '请重新登录。')
        return send(state())
      }
      if (path === '/api/chatgpt/start' || path === '/api/chatgpt/check') requireNetwork()
      if (local && post && path === '/api/chatgpt/start') return send(await gpt.start(session))
      if (local && post && path === '/api/chatgpt/check') return send(await gpt.check())
      if (local && post && path === '/api/chatgpt/disconnect')
        return send(await gpt.disconnect(session, offline))
      if (path === '/api/access' && post) {
        if (!local) reject(403, '仅本机正式版提供智能体接口。')
        await access.configure(body)
        for (const [s] of streams) {
          streams.delete(s)
          s.end()
        }
        for (const token of sessions.keys()) if (token !== session.token) sessions.delete(token)
        if (!password) {
          sessions.delete(session.token)
          session.token = randomBytes(32).toString('hex')
          sessions.set(session.token, session)
          access.remember(session.token)
          cookie(res, session.token, true)
        }
        notify()
        return send(state())
      }
      if (path === '/api/agent/decision' && post) {
        await access.decide(body, active)
        return send(state())
      }
      if (path === '/api/logout') {
        if (access.remembered(session.token)) access.remember(null)
        access.close()
        sessions.delete(session.token)
        if (session.gpt) await gpt.disconnect(session, offline)
        res.setHeader('Set-Cookie', 'ideabook=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0')
        return send({ ok: true })
      }
      if (local && post && path === '/api/kimi') {
        if (!kimiModels.includes(body.model)) reject(400, '不支持这个 Kimi 模型。')
        if (body.key !== undefined || body.persist === true) {
          const key = field(body.key ?? session.kimiKey, 256, 'Kimi API Key', true)
          if (key && !/^[!-~]{8,256}$/.test(key)) reject(400, '请检查 Kimi 密钥格式。')
          if (body.persist === true) {
            if (body.key === undefined && !key) reject(400, '请先填写 Kimi 密钥。')
            await kimiVault.update(key)
            session.kimiKey = ''
          } else session.kimiKey = key
        }
        session.kimiModel = body.model
        return send(status())
      }
      if (path === '/api/settings') {
        if (!models.includes(body.model)) reject(400, '不支持这个模型。')
        if (body.persist === true && body.key === undefined) {
          if (!session.key) reject(400, '请先填写 DeepSeek 密钥。')
          await vault.update(session.key)
          session.key = ''
        } else if (body.key !== undefined) {
          const key = field(body.key, 256, 'API Key', true)
          if (key && !/^[!-~]{8,256}$/.test(key)) reject(400, '请检查 API Key 格式。')
          if (body.persist === true) {
            await vault.update(key)
            session.key = ''
          } else session.key = key
        }
        session.model = body.model
        return send(status())
      }
      if (['/api/organize', '/api/answer', '/api/article', '/api/media'].includes(path)) {
        if (path !== '/api/media' || req.url.includes('?asr=1')) requireNetwork()
        if (session.pending) reject(429, '已有整理任务，请稍后重试。')
        session.pending = true
        const controller = new AbortController()
        res.once('close', () => controller.abort())
        try {
          const ctx = {
            ...settingsFor(session, AbortSignal.any([controller.signal, network.signal]), body.gptModel),
            db,
            engine: body.engine ?? 'deepseek',
          }
          if (path === '/api/article') {
            if (!local && ctx.engine !== 'deepseek') reject(400, '此网页提取服务仅供本机使用。')
            return send(await article(body.url, { ...ctx, wechat: adapters.wechat }))
          }
          if (path === '/api/media') return send(await media(req, ctx, req.url.includes('?asr=1')))
          ctx.generate = generator(session, ctx.engine, ctx)
          if (path === '/api/answer') {
            if (body.repositories !== undefined) {
              if (!local) reject(403, '仓库问答仅供本机使用。')
              ctx.repositories = catalog.approved(session, body)
              if (!active()) reject(401, '请重新登录。')
            }
            return send(await answer(body, ctx))
          }
          if (body.images?.length && body.vision === 'skip') body.images = []
          if (body.images?.length && (body.vision || ctx.engine) === 'kimicode')
            reject(400, 'Kimi Code 仅支持文字，请另选读图服务。')
          if (body.images?.length && body.vision && body.vision !== ctx.engine)
            ctx.vision = generator(session, body.vision, ctx)
          if (body.mode === 'research') {
            const service = body.searchEngine ?? ctx.engine
            ctx.search = async (query) => {
              try {
                if (service === 'github' && local) {
                  const matches = await github.search(query, ctx.signal)
                  return [...matches.code, ...matches.repos].map((ref) => ({
                    title: ref.name,
                    url: ref.url,
                    summary: ref.summary,
                  }))
                }
                requireEngine(service, ctx)
                return await searchWeb(searchContext(session, ctx), service, query)
              } catch (e) {
                if (e.status) e.stage = 'search'
                throw e
              }
            }
          }
          ctx.folders = body.includeLibrary === true ? db.snapshot().folders.map((f) => f.name) : []
          return send(await organize(body, ctx))
        } finally {
          session.pending = false
        }
      }
      if (path === '/api/change') {
        const id = db.mutate(body.action, body)
        notify()
        return send(state(id))
      }
      reject(404, '未知接口。')
    } catch (error) {
      if (!error.status) console.error('请求失败', error.code ?? error.name)
      if (!res.headersSent && !res.destroyed)
        send(
          {
            error: error.status ? error.message : '服务暂时不可用，请稍后重试。',
            stage: error.stage === 'search' ? 'search' : undefined,
          },
          error.status ?? 500,
        )
    }
  }
  return { server, host, port, online: () => !offline, checkDaily: () => daily && daily.check() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dev = process.argv.includes('--dev')
  const local = !process.env.APP_ORIGIN && ['localhost', '127.0.0.1'].includes(process.env.HOST || '127.0.0.1')
  const open = process.platform === 'win32' && local && process.argv.includes('--open')
  const url =
    process.env.APP_ORIGIN ||
    'http://' + (process.env.HOST || '127.0.0.1') + ':' + Number(process.env.PORT || 3210)
  const launch = () => {
    console.log('IdeaBook 已启动', url)
    if (open) execFile('explorer.exe', [url], { windowsHide: true }, () => {})
  }
  let running = false
  if (open) {
    try {
      const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1500) })
      running = r.ok && (await r.text()).includes('<title>IdeaBook · 我的笔记</title>')
    } catch {}
  }
  if (running) launch()
  else {
    const { server, port, host } = await createNotebookServer(process.env, dev)
    server.listen(port, host, launch)
  }
}
