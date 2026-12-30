import test from 'node:test'
import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { serve, proposal } from './fixture.mjs'
import { createAccess } from '../server/access.mjs'
import { chatgptConnection } from '../server/chatgpt.mjs'
import { chatgptTransport } from '../server/chatgpt-network.mjs'

const password = 'only-test-library-pass'
test('stdio tools can only request. Explicit grants apply once to exact versions on the original connection', async (t) => {
  const app = await serve(43110)
  const { call, base } = app
  const child = spawn(process.execPath, ['server/mcp.mjs', '43110'], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  t.after(async () => {
    child.kill()
    await app.close()
  })
  const queue = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const next = async () => JSON.parse((await queue.next()).value)
  const write = (id, method, params) =>
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  write(1, 'initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'test-local' } })
  assert.equal((await next()).result.protocolVersion, '2025-11-25')
  write(2, 'tools/list', {})
  assert.deepEqual(
    (await next()).result.tools.map((t) => t.name),
    ['request_notes'],
  )
  write(3, 'server/discover', {})
  assert.ok((await next()).result.supportedVersions.includes('2026-07-28'))
  const ask = (id) =>
    write(id, 'tools/call', { name: 'request_notes', arguments: { purpose: '项目讨论', query: '筹备' } })
  ask(4)
  assert.ok((await next()).result.isError)
  const ref = await call('change', { action: 'confirm', ...proposal, extra: { record: 'hidden-original' } })
  await call('change', { action: 'confirm', ...proposal, title: 'another-secret', content: 'never-release' })
  const before = await fetch(base + '/api/state')
  const cookie = before.headers.get('set-cookie').split(';')[0]
  const settings = await call('access', { enabled: true, next: password })
  assert.equal(settings.value.settings.agentEnabled, true)
  for (const path of ['state', 'backup', 'events', 'history/' + ref.value.id]) {
    assert.equal((await fetch(base + '/api/' + path, { headers: { cookie } })).status, 401)
  }
  const waiting = async () => {
    for (let i = 0; i < 60; i++) {
      const request = (await call('state')).value.settings.requests[0]
      if (request) return request.id
      await delay(25)
    }
    throw Error('No request')
  }
  ask(5)
  const first = await waiting()
  const allow = { allow: true, notes: [{ id: ref.value.id, version: 1 }] }
  assert.equal((await call('agent/decision', { ...allow, id: first, notes: [] })).status, 400)
  assert.equal((await call('agent/decision', { ...allow, id: first })).status, 200)
  const out = (await next()).result
  assert.deepEqual(JSON.parse(out.content[0].text), [{ title: proposal.title, content: proposal.content }])
  assert.equal((await call('agent/decision', { ...allow, id: first })).status, 409)
  ask(6)
  const second = await waiting()
  assert.notEqual(second, first)
  await call('agent/decision', { allow: false, id: second })
  assert.ok((await next()).result.isError)
  ask(7)
  const third = await waiting()
  await call('change', { action: 'confirm', ...proposal, id: ref.value.id, version: 1, content: 'edited' })
  assert.equal((await call('agent/decision', { ...allow, id: third })).status, 409)
  await call('access', { enabled: false })
  assert.ok((await next()).result.isError)
  ask(8)
  assert.ok((await next()).result.isError)
  assert.equal((await fetch(base + '/api/state')).status, 401)
  await call('logout', {})
  assert.equal((await call('state')).status, 401)
  assert.equal((await call('login', { password })).status, 200)
})
test('abandoned and timed out reads disclose nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const access = createAccess({ db: { access: () => ({ enabled: true }) }, password, notify: () => {} })
  const res = new EventEmitter()
  const p = access.request({ client: 'A', purpose: 'reading' }, res)
  const id = access.status().requests[0].id
  t.mock.timers.tick(101000)
  assert.ok((await p).error)
  await assert.rejects(access.decide({ id, allow: true }, () => true))
  const pending = access.request({ client: 'B', purpose: 'question' }, res)
  res.emit('close')
  assert.ok((await pending).error)
  assert.equal(access.status().requests.length, 0)
})
test('isolated Codex uses stdin, no inherited provider secrets or history; credentials persist only on request', async (t) => {
  let stored = '',
    input = '',
    flags,
    env
  function execute(bin, args, opts, done) {
    flags = args
    env = opts.env
    return {
      stdin: {
        on() {},
        end(text) {
          input = text
          done(null, JSON.stringify(proposal))
        },
      },
    }
  }
  const vault = async (op, key) => {
    if (op === 'save') stored = key
    if (op === 'delete') stored = ''
    return stored
  }
  const { call, close } = await serve(43111, {}, undefined, { codex: 'fake', execute, vault })
  t.after(close)
  const s = await call('settings', { model: 'deepseek-flash', persist: true, key: 'sk-do-not-disclose' })
  assert.equal(s.value.savedKey, true)
  assert.equal(stored, 'sk-do-not-disclose')
  assert.ok(!JSON.stringify(s).includes(stored))
  await call('change', { action: 'confirm', ...proposal, title: 'another-secret' })
  const result = await call('organize', { source: 'current-material', engine: 'codex', includeLibrary: false })
  assert.equal(result.value.title, proposal.title)
  assert.ok(flags.includes('--ephemeral') && flags.includes('read-only') && !flags.includes('current-material'))
  assert.ok(
    !env.DEEPSEEK_API_KEY &&
      !env.CODEX_API_KEY &&
      !input.includes('another-secret') &&
      input.includes('current-material'),
  )
  await call('settings', { model: 'deepseek-flash', persist: true, key: '' })
  assert.equal(stored, '')
})

test('ChatGPT official callback, verified identity, streaming, no tools or conversation links', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'idea-auth-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const issuer = 'https://auth.openai.com'
  let nonce,
    body,
    broken = false
  const request = async (url, opts) => {
    if (url.endsWith('/openid-configuration'))
      return Response.json({ issuer, jwks_uri: issuer + '/keys', revocation_endpoint: issuer + '/revoke' })
    if (url.endsWith('/keys')) return Response.json({ keys: [await exportJWK(publicKey)] })
    if (url.endsWith('/revoke')) return new Response(null)
    if (url.endsWith('/oauth/token')) {
      const id_token = await new SignJWT({ nonce })
        .setProtectedHeader({ alg: 'RS256' })
        .setSubject('mock')
        .setAudience('oaiapp_mock')
        .setIssuer(issuer)
        .setExpirationTime('5m')
        .sign(privateKey)
      return Response.json({
        id_token,
        access_token: 'fixture',
        refresh_token: 'fixture2',
        scope: 'resource.invoke chatgpt.tokens.use.direct',
      })
    }
    if (url.endsWith('/models'))
      return Response.json({ models: [{ slug: 'unit', display_name: 'test', visibility: 'list' }] })
    body = JSON.parse(opts.body)
    return new Response(
      'data: {"type":"response.output_text.delta","delta":"hello"}\n\n' +
        (broken ? '' : 'data: {"type":"response.completed"}\n\n'),
    )
  }
  const auth = chatgptConnection({ port: 3210, request, profileDir: dir, notify: () => {} })
  const session = {}
  const start = new URL((await auth.start(session)).url)
  nonce = start.searchParams.get('nonce')
  const cb = new URL(start.searchParams.get('redirect_uri'))
  cb.searchParams.set('client_id', 'oaiapp_mock')
  cb.searchParams.set('code', 'fake')
  await assert.rejects(auth.callback(cb, () => true))
  cb.searchParams.set('state', start.searchParams.get('state'))
  await auth.callback(cb, () => true)
  await assert.rejects(auth.callback(cb, () => true))
  const call = () => auth.chat(session, 'unit', 'system', {}, [], new AbortController().signal)
  assert.equal(await call(), 'hello')
  assert.ok(body.store === false && body.stream && !body.tools && !body.previous_response_id)
  broken = true
  await assert.rejects(call())
  assert.ok((await auth.disconnect(session)).revoked)
  await assert.rejects(call())
})

test('ChatGPT uses only per-host loopback proxies and respects Windows bypasses', async () => {
  let hits = 0,
    closed = 0
  const send = chatgptTransport({
    system: true,
    routes: async () => (++hits === 1 ? ['http://127.0.0.1:8111/', '-'] : ['-', 'http://remote.invalid/']),
    agent: (url) => ({
      url,
      close: async () => {
        closed++
      },
    }),
    request: async (_url, options) => options?.dispatcher?.url || 'direct',
  })
  const login = 'https://auth.openai.com/',
    api = 'https://api.openai.com/v1/models'
  assert.deepEqual(await Promise.all([send(login), send(api)]), ['http://127.0.0.1:8111', 'direct'])
  assert.equal(hits, 1)
  await assert.rejects(send('https://example.org/'))
  send.reset()
  assert.equal(await send(login), 'direct')
  assert.equal(await send(api), 'direct')
  assert.equal(closed, 1)
  send.close()
})

test('ChatGPT check sends no notes or credentials, expects JSON auth challenge and reports sanitized failures', async (t) => {
  let fail = ''
  const issuer = 'https://auth.openai.com'
  const mock = async (url, opts) => {
    if (url.endsWith('/oauth/token'))
      return Response.json({ error: 'invalid_grant', error_description: 'secret-body' }, { status: 400 })
    assert.equal(opts.headers, undefined)
    assert.equal(opts.body, undefined)
    if (fail && url.endsWith(fail)) return new Response('<html>secret-body</html>', { status: 403 })
    if (url.endsWith('/openid-configuration')) return Response.json({ issuer, jwks_uri: issuer + '/keys' })
    if (url.endsWith('/keys')) return Response.json({ keys: [{ kty: 'RSA' }] })
    if (fail === 'timeout') throw new DOMException('secret-body', 'TimeoutError')
    assert.equal(url, 'https://api.openai.com/v1/models')
    return Response.json({ error: { message: 'no bearer' } }, { status: 401 })
  }
  const { call, close } = await serve(43112, {}, mock)
  t.after(close)
  const check = () => call('chatgpt/check', {})
  assert.deepEqual((await check()).value, { ok: true })
  for (const [path, stage] of [
    ['openid-configuration', '获取身份配置'],
    ['keys', '获取身份公钥'],
    ['models', '检测模型服务'],
    ['timeout', '超时'],
  ]) {
    fail = path
    const response = await check()
    assert.equal(response.status, 502)
    assert.ok(response.value.error.includes(stage))
    if (fail !== 'timeout') assert.match(response.value.error, /HTTP 403/)
    assert.doesNotMatch(response.value.error, /secret-body|套餐/)
  }
  const start = new URL((await call('chatgpt/start', {})).value.url)
  const callback = new URL(start.searchParams.get('redirect_uri'))
  callback.search = new URLSearchParams({
    code: 'secret-code',
    state: start.searchParams.get('state'),
    client_id: 'mock',
  })
  const response = await fetch(callback)
  const message = await response.text()
  assert.match(message, /兑换授权码.*HTTP 400.*授权码或登录已失效/)
  assert.doesNotMatch(message, /secret-body|secret-code/)
  assert.equal((await call('state')).value.settings.chatgptError, message)
  await call('chatgpt/start', {})
  assert.equal((await call('state')).value.settings.chatgptError, undefined)
})
