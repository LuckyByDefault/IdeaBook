import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { jwtVerify, createLocalJWKSet } from 'jose'
import { chatgptTransport } from './chatgpt-network.mjs'
import { reject } from './storage.mjs'

const issuer = 'https://auth.openai.com'
const resource = 'https://api.openai.com/v1'
const scope = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'
const random = () => randomBytes(32).toString('base64url')
const hash = (value) => createHash('sha256').update(value).digest('base64url')
const direct = 'chatgpt.tokens.use.direct'

function recovery(status, data) {
  const reason = typeof data?.error === 'string' ? data.error : data?.error?.code
  if (reason === 'invalid_grant') return '授权码或登录已失效，请重新发起授权。'
  if (reason === 'invalid_client') return '应用注册信息无效，请检查 ChatGPT 中的应用授权。'
  if (status === 429) return '请求受限，请稍后再试。'
  if (status === 401) return '请重新连接 ChatGPT。'
  if (!data) return '请检查网络与系统代理，随后检测连接。'
  if (status === 403) return '请核对账号、工作区权限和网络访问限制。'
  return '请稍后重试。'
}

async function streamText(response, web) {
  let text = '',
    buffer = ''
  // Some streamed responses omit previously emitted items in the final snapshot.
  const items = [],
    citations = [],
    completed = new Set()
  const reader = response.body.pipeThrough(new TextDecoderStream())
  for await (const chunk of reader) {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const data = line.substring(5).trim()
      if (!data || data === '[DONE]') continue
      const e = JSON.parse(data)
      if (e.type === 'response.output_text.delta') text += e.delta
      if (web) {
        if (e.type === 'response.output_item.done' && e.item) items.push(e.item)
        if (e.type === 'response.web_search_call.completed' && e.item_id) completed.add(e.item_id)
        if (e.type === 'response.output_text.annotation.added' && e.annotation) citations.push(e.annotation)
        if (e.type === 'response.output_text.done' && !text) text = e.text || ''
      }
      if (e.type === 'response.completed' && (!e.response?.status || e.response.status === 'completed')) {
        if (web) {
          const output = e.response.output || []
          const events = [...items, ...output]
          const calls = events.filter((x) => x.type === 'web_search_call')
          const failed = new Set(
            calls.filter((x) => ['failed', 'incomplete'].includes(x.status)).map((x) => x.id),
          )
          const searches = calls.filter(
            (x) => !failed.has(x.id) && (x.status === 'completed' || completed.has(x.id)),
          )
          const parts = (list) => list.flatMap((x) => x.content || []).filter((x) => x.type === 'output_text')
          const body = (list) =>
            parts(list)
              .map((x) => x.text)
              .join('')
          const answer = body(output) || body(items) || text
          const annotations = [...citations, ...parts(events).flatMap((x) => x.annotations || [])]
          for (const id of completed) if (!failed.has(id)) searches.push({ type: 'web_search_call', id })
          return searchResults([
            ...searches.map((item) => ({ ...item, status: 'completed' })),
            { type: 'message', content: [{ type: 'output_text', text: answer, annotations }] },
          ])
        }
        return (
          e.response?.output
            ?.flatMap((x) => x.content || [])
            .filter((x) => x.type === 'output_text')
            .map((x) => x.text)
            .join('') || text
        )
      }
      if (['response.failed', 'response.incomplete', 'error'].includes(e.type))
        reject(502, 'ChatGPT 返回未完成，请检查模型支持和订阅额度。')
    }
  }
  reject(502, 'ChatGPT 连接中断，未接收完整结果。')
}

// Treat only sources from an actual search and API-supplied citations as evidence.
export function searchResults(output = []) {
  const calls = output.filter((x) => x.type === 'web_search_call' && x.status === 'completed')
  if (!calls.length) reject(422, '未收到 ChatGPT 完成联网检索的记录。请更换检索服务，或仅整理已有材料。')
  const links = new Map()
  const parts = output.flatMap((x) => x.content || []).filter((x) => x.type === 'output_text')
  for (const c of calls)
    for (const source of c.action?.sources || []) if (source.url) links.set(source.url, source)
  for (const part of parts)
    for (const a of part.annotations || []) if (a.type === 'url_citation' && a.url) links.set(a.url, a)
  const text = parts.map((x) => x.text).join('')
  let results
  try {
    results = JSON.parse(
      text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    ).results
  } catch {}
  if (Array.isArray(results)) {
    const verified = results.filter((x) => links.has(x?.url))
    if (verified.length) return verified
  }
  return [...links]
    .filter(([, a]) => Number.isInteger(a.start_index))
    .map(([url, a]) => ({
      url,
      title: a.title || url,
      summary: text.slice(Math.max(0, a.start_index - 480), a.start_index),
    }))
}

// Only the installation ID and registration are saved locally. Tokens live in
// the initiating IdeaBook session, never in the notebook, browser, or backups.
export function chatgptConnection({
  port,
  requireNetwork = () => {},
  request = chatgptTransport(),
  notify,
  profileDir = join(process.env.LOCALAPPDATA || homedir(), 'IdeaBook'),
}) {
  const profileFile = join(profileDir, 'chatgpt-registration.json')
  const redirect_uri = `http://127.0.0.1:${port}/auth/callback`
  let pending
  async function store(value) {
    await mkdir(profileDir, { recursive: true, mode: 0o700 })
    const temp = profileFile + '.' + randomUUID()
    await writeFile(temp, JSON.stringify(value), { mode: 0o600 })
    await rename(temp, profileFile)
  }
  async function json(stage, url, options = {}, probe = false) {
    requireNetwork()
    let r
    try {
      r = await request(url, { redirect: 'error', signal: AbortSignal.timeout(30000), ...options })
    } catch (e) {
      const timeout = e.name === 'TimeoutError' || e.cause?.code === 'UND_ERR_CONNECT_TIMEOUT'
      reject(502, `ChatGPT · ${stage}${timeout ? '超时' : '连接失败'}，请检查网络与系统代理后重试。`)
    }
    // Never expose upstream response text, OAuth parameters or error descriptions.
    const data = await r.json().catch(() => null)
    if (probe && r.status === 401 && data?.error) return
    if (!r.ok) reject(502, `ChatGPT · ${stage}失败（HTTP ${r.status}）。${recovery(r.status, data)}`)
    if (!data || typeof data !== 'object') reject(502, `ChatGPT · ${stage}返回格式异常，请检查网络与系统代理。`)
    return data
  }
  async function start(session) {
    request.reset?.()
    delete session.gptError
    let profile
    try {
      profile = JSON.parse(await readFile(profileFile, 'utf8'))
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
      profile = { host: 'urn:uuid:' + randomUUID() }
      await store(profile)
    }
    const flow = {
      profile,
      session,
      verifier: random(),
      state: random(),
      nonce: random(),
      until: Date.now() + 300000,
    }
    pending = flow
    const url = new URL(issuer + '/api/accounts/authorize')
    url.search = new URLSearchParams({
      client_id: profile.client || 'dynamic_agent_client',
      ...(!profile.client && { agent_name_hint: 'IdeaBook' }),
      ext_agent_host_id: profile.host,
      response_type: 'code',
      redirect_uri,
      resource,
      scope,
      state: flow.state,
      nonce: flow.nonce,
      code_challenge_method: 'S256',
      code_challenge: hash(flow.verifier),
    }).toString()
    return { url: url.href }
  }
  const token = (body) =>
    json(
      body.grant_type === 'refresh_token' ? '刷新登录' : '兑换授权码',
      issuer + '/api/accounts/oauth/token',
      {
        method: 'POST',
        body: new URLSearchParams({ ...body, resource }),
      },
    )
  const discovery = async () => {
    const config = await json('获取身份配置', issuer + '/.well-known/openid-configuration')
    if (
      config.issuer !== issuer ||
      !URL.canParse(config.jwks_uri) ||
      new URL(config.jwks_uri).origin !== issuer
    )
      reject(502, 'ChatGPT 身份服务配置异常。')
    return config
  }
  async function signingKeys() {
    const config = await discovery()
    const keys = await json('获取身份公钥', config.jwks_uri)
    if (!Array.isArray(keys.keys) || !keys.keys.length) reject(502, 'ChatGPT 身份公钥不可用。')
    return createLocalJWKSet(keys)
  }
  async function check() {
    request.reset?.()
    await signingKeys()
    // An unauthenticated JSON 401 is expected. This never tests the user's entitlement.
    await json('检测模型服务', resource + '/models', {}, true)
    return { ok: true }
  }
  const permission = (grant) =>
    !!grant.access_token && typeof grant.scope === 'string' && grant.scope.split(/\s+/).includes(direct)
  async function callback(url, isActive) {
    const q = url.searchParams
    const flow = pending
    if (!flow || flow.state !== q.get('state') || flow.until < Date.now() || !isActive(flow.session))
      reject(403, '授权已过期，请回到 IdeaBook 重试。')
    pending = undefined
    try {
      await authorize(flow, q, isActive)
    } catch (error) {
      if (isActive(flow.session)) {
        flow.session.gptError = error.status ? error.message : 'ChatGPT 授权校验失败，请重试。'
        notify()
      }
      throw error
    }
  }
  async function authorize(flow, q, isActive) {
    const { profile, session } = flow
    const client = q.get('client_id') || profile.client
    if (
      q.has('error') ||
      !q.get('code') ||
      !client ||
      client === 'dynamic_agent_client' ||
      (profile.client && profile.client !== client)
    )
      reject(400, '未完成 ChatGPT 授权。')
    if (!profile.client) {
      profile.client = client
      await store(profile)
    }
    const grant = await token({
      client_id: client,
      code: q.get('code'),
      code_verifier: flow.verifier,
      redirect_uri,
      grant_type: 'authorization_code',
    })
    if (!permission(grant)) reject(403, '未获套餐使用权限，请在 ChatGPT 中检查授权。')
    const jwks = await signingKeys()
    const { payload } = await jwtVerify(grant.id_token, jwks, {
      issuer,
      audience: client,
      algorithms: ['RS256', 'ES256'],
      requiredClaims: ['exp', 'nonce', 'sub'],
    }).catch(() => reject(403, 'ChatGPT 身份验证失败，请检查本机时间并重新授权。'))
    if (
      payload.nonce !== flow.nonce ||
      !payload.sub ||
      (profile.subject && profile.subject !== hash(payload.sub))
    )
      reject(403, '登录账号不匹配。')
    await store({ ...profile, subject: hash(payload.sub) })
    const result = await json('查询可用模型', resource + '/models', {
      headers: { Authorization: 'Bearer ' + grant.access_token },
    })
    const models = (Array.isArray(result.models) ? result.models : [])
      .filter((x) => x?.visibility === 'list' && typeof x.slug === 'string' && x.slug)
      .map((x) => ({ id: x.slug, name: x.display_name || x.slug }))
    if (!models.length || !isActive(session)) reject(403, '当前 ChatGPT 会话没有可用模型。')
    delete session.gptError
    session.gpt = { client, grant, models, expires: Date.now() + 1000 * (grant.expires_in || 3600) }
    notify()
  }
  async function disconnect(session, offline = false) {
    if (pending?.session === session) pending = undefined
    const connection = session.gpt
    delete session.gpt
    delete session.gptError
    notify()
    if (!connection?.grant.refresh_token) return { revoked: true }
    if (offline) return { revoked: false }
    try {
      const endpoint = (await discovery()).revocation_endpoint
      requireNetwork()
      if (!endpoint || new URL(endpoint).origin !== issuer) return { revoked: false }
      const result = await request(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        body: new URLSearchParams({
          token: connection.grant.refresh_token,
          token_type_hint: 'refresh_token',
          client_id: connection.client,
        }),
      })
      return { revoked: result.ok }
    } catch {
      return { revoked: false }
    }
  }
  async function chat(session, model, system, info, images, signal, web = false) {
    const c = session.gpt
    if (!c || !c.models.some((x) => x.id === model)) reject(400, '请在设置里连接 ChatGPT 并选择可用模型。')
    try {
      if (c.expires < Date.now() + 60000) {
        if (!c.grant.refresh_token) reject(400, 'ChatGPT 登录已过期。')
        const next = await token({
          client_id: c.client,
          refresh_token: c.grant.refresh_token,
          grant_type: 'refresh_token',
        })
        const updated = { ...c.grant, ...next }
        if (!next.access_token || !permission(updated)) reject(403, '请重新授权 ChatGPT。')
        c.grant = updated
        c.expires = Date.now() + 1000 * (next.expires_in || 3600)
      }
      const content = [{ type: 'input_text', text: JSON.stringify(info) }]
      for (const img of images)
        content.push(
          { type: 'input_text', text: `图 ${img.key}（${img.name}）` },
          { type: 'input_image', image_url: img.data },
        )
      if (session.gpt !== c) reject(403, '已断开 ChatGPT。')
      requireNetwork()
      const r = await request(resource + '/responses', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
        headers: {
          Authorization: 'Bearer ' + c.grant.access_token,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          model,
          store: false,
          stream: true,
          ...(web
            ? {
                tools: [{ type: 'web_search' }],
                tool_choice: 'required',
                include: ['web_search_call.action.sources'],
              }
            : {}),
          instructions: system,
          input: [{ role: 'user', content }],
        }),
      })
      if (!r.ok)
        reject(
          502,
          web && [400, 403].includes(r.status)
            ? '所选 ChatGPT 模型或账号无法使用联网搜索，请在分步设置中改选检索服务。'
            : r.status === 429
              ? 'ChatGPT 使用额度受限，请稍后再试。'
              : 'ChatGPT 请求失败，请检查账号权限及所选模型。',
        )
      return await streamText(r, web)
    } catch (e) {
      if (e.status) throw e
      reject(502, 'ChatGPT 连接失败或授权过期，请检查网络和授权。')
    }
  }
  return { start, callback, disconnect, chat, check, close: () => request.close?.() }
}
