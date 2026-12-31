import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { repositoryLibrary, eligible } from '../server/catalog.mjs'
import { githubClient } from '../server/github.mjs'
import { chatgptConnection } from '../server/chatgpt.mjs'
import { serve, proposal } from './fixture.mjs'

const make = (name, p = true) => ({
  name: 'demo/' + name,
  private: p,
  branch: 'main',
  updated: 'now',
  summary: '',
  url: 'https://github.com/demo/' + name,
})
const row = (path, sha = 'a') => ({ path, mode: '100644', type: 'blob', size: 80, sha: sha.repeat(40) })
function mock() {
  const counts = { network: 0, files: 0 }
  const gh = {
    counts,
    repos: [make('one'), make('two', false)],
    identity: async () => 'demo',
    mine: async () => {
      counts.network++
      return { login: await gh.identity(), repos: gh.repos }
    },
    tree: async () => [row('demo.ts'), row('README.md', 'b'), row('.env'), row('access-token.js')],
    blobs: async (r, files) => {
      counts.files += files.length
      return files.map((f) =>
        f.path.endsWith('.ts') ? 'lookup ' + r.name + ' local code' : 'README ' + r.name,
      )
    },
    request: async () => {
      counts.network++
      throw Error('unexpected access')
    },
  }
  return gh
}
test('GitHub paginates owned public and private repositories and excludes collaborators', async () => {
  const gh = githubClient({
    proxy: async () => ({}),
    run: async (_, args) => {
      const path = args.at(-1)
      if (path === 'user') return { stdout: '{"login":"demo"}' }
      assert.match(path, /^user\/repos\?affiliation=owner&visibility=all.*per_page=100&page=[12]$/)
      const rows = path.endsWith('1')
        ? Array.from({ length: 100 }, (_, i) => ({ private: true, full_name: 'demo/r' + i }))
        : [
            { private: false, full_name: 'demo/last' },
            { private: true, full_name: 'other/private' },
          ]
      return { stdout: JSON.stringify(rows) }
    },
  })
  const listing = await gh.mine()
  assert.equal(listing.repos.length, 101)
  assert.equal(listing.repos.at(-1).name, 'demo/last')
})
test('Local store survives restart, syncs by blob ID, rejects account changes and preserves complete snapshots', async (t) => {
  const root = await mkdtemp(resolve('test-results', 'repos-'))
  const path = join(root, 'local.sqlite')
  const gh = mock(),
    signal = new AbortController().signal
  let cat = repositoryLibrary(path, gh)
  t.after(async () => {
    cat.close()
    await rm(root, { recursive: true, force: true })
  })
  for (const f of [
    '.env',
    'vendor/main.js',
    'node_modules/demo/index.ts',
    'secrets.md',
    'credential.json',
    'key.pem',
    'build/pages.js',
    'app.min.js',
    'test.png',
  ])
    assert.ok(!eligible(row(f)))
  assert.ok(!eligible({ ...row('code.py'), size: 500000 }))
  assert.ok(!eligible({ ...row('code.py'), mode: '120000' }))
  const info = await cat.sync(signal)
  assert.equal(info.files, 4)
  assert.equal(info.private, 1)
  cat.close()
  cat = repositoryLibrary(path, gh)
  assert.equal(cat.preview('demo/one').text, 'README demo/one')
  await cat.sync(signal)
  assert.equal(gh.counts.files, 4)
  gh.identity = async () => 'different'
  await assert.rejects(cat.sync(signal), /登录账号/)
  gh.identity = async () => 'demo'
  gh.repos = [make('one')]
  gh.tree = async () => [row('updated.py', 'd')]
  gh.blobs = async () => {
    throw Error('offline')
  }
  await assert.rejects(cat.sync(signal), /offline/)
  assert.equal(cat.status().files, 4)
  gh.blobs = async () => ['changed']
  await cat.sync(signal)
  assert.equal(cat.status().count, 1)
  assert.equal(cat.status().files, 1)
  assert.equal(cat.lookup({}, 'lookup').results.length, 0)
  assert.equal(cat.lookup({}, 'changed').results.length, 1)
  cat.clear()
  assert.equal(cat.status().files, 0)
})
test('Offline searching requires no network or AI. Only one reviewed selection may be sent. No catalog in state or notes backup', async (t) => {
  const github = mock(),
    sent = []
  const app = await serve(
    43221,
    { DEEPSEEK_API_KEY: 'sample-key' },
    async (_, opts) => {
      sent.push(JSON.parse(opts.body))
      return Response.json({ choices: [{ message: { content: JSON.stringify({ answer: 'OK [1]' }) } }] })
    },
    { github },
  )
  t.after(app.close)
  const call = (action, fields = {}) => app.call('github', { action, ...fields })
  assert.equal((await call('sync')).value.files, 4)
  const state = JSON.stringify((await app.call('state')).value)
  assert.ok(!state.includes('demo/one') && !state.includes('demo/two'))
  const backup = await fetch(app.base + '/api/backup')
  assert.equal(backup.status, 200)
  assert.ok(!Buffer.from(await backup.arrayBuffer()).includes('demo/one'))
  await app.call('offline', { enabled: true })
  const lookup = await call('lookup', { query: 'lookup' })
  assert.equal(lookup.value.results.length, 2)
  const fields = {
    ids: [],
    repositories: [0],
    ticket: lookup.value.ticket,
    question: 'lookup',
    engine: 'deepseek',
  }
  for (const [route, body] of [
    ['answer', fields],
    ['article', { url: 'https://example.org' }],
    ['organize', { source: 'example' }],
    ['chatgpt/check', {}],
    ['github', { action: 'search', query: 'public' }],
    ['github', { action: 'sync' }],
    ['upload', {}],
    ['daily', { action: 'generate' }],
  ])
    assert.equal((await app.call(route, body)).status, 403, route)
  assert.equal(github.counts.network, 1)
  assert.equal(sent.length, 0)
  await app.call('offline', { enabled: false })
  assert.equal((await app.call('answer', fields)).status, 200)
  assert.ok(JSON.stringify(sent).includes('demo/one') && !JSON.stringify(sent).includes('demo/two'))
  assert.equal((await app.call('answer', fields)).status, 409)
  const fresh = await call('lookup', { query: 'lookup' })
  await call('clear', { confirm: true })
  assert.equal((await app.call('answer', { ...fields, ticket: fresh.value.ticket })).status, 409)
  assert.equal(sent.length, 1)
})
test('Research can use public GitHub evidence without sending notes or using a web model', async (t) => {
  const github = {
    search: async (q) => {
      assert.equal(q, 'reading')
      return { repos: [], code: [make('open', false)] }
    },
  }
  const app = await serve(
    43222,
    { DEEPSEEK_API_KEY: 'sample-key' },
    async (url, opts) => {
      assert.ok(url.endsWith('chat/completions'))
      assert.ok(opts.body.includes('demo/open'))
      return Response.json({ choices: [{ message: { content: JSON.stringify(proposal) } }] })
    },
    { github },
  )
  t.after(app.close)
  const payload = { mode: 'research', searchEngine: 'github', query: 'reading', source: 'unpublished material' }
  const ok = await app.call('organize', payload)
  assert.equal(ok.value.links[0].url, make('open').url)
  github.search = async () => ({ repos: [], code: [] })
  assert.equal((await app.call('organize', payload)).value.stage, 'search')
})
test('ChatGPT accepts completed streamed searches with verified sources, rejects missing or failed search', async () => {
  const url = 'https://example.org/topic'
  const hit = { url, title: 'Reading', summary: 'Compare weekly practice' }
  const text = JSON.stringify({ results: [hit, { ...hit, url: 'https://example.net/other' }] })
  const item = { type: 'web_search_call', id: 'ws1', status: 'completed', action: { sources: [{ url }] } }
  let events = []
  const session = {
    gpt: { models: [{ id: 'test' }], grant: { access_token: 'example' }, expires: Date.now() + 600000 },
  }
  const connection = chatgptConnection({
    request: async () =>
      new Response(
        [
          ...events,
          { type: 'response.output_text.delta', delta: text },
          { type: 'response.completed', response: { status: 'completed', output: [] } },
        ]
          .map((e) => 'data: ' + JSON.stringify(e) + '\n\n')
          .join(''),
      ),
  })
  const search = () =>
    connection.chat(session, 'test', 'search', { query: 'review' }, [], new AbortController().signal, true)
  events = [{ type: 'response.output_item.done', item }]
  assert.deepEqual(await search(), [hit])
  events = [
    { type: 'response.web_search_call.completed', item_id: 'ws1' },
    { type: 'response.output_text.annotation.added', annotation: { type: 'url_citation', url } },
  ]
  assert.deepEqual(await search(), [hit])
  events.push({ type: 'response.output_item.done', item: { ...item, status: 'failed' } })
  await assert.rejects(search(), /检索/)
  events = []
  await assert.rejects(search(), /检索/)
  connection.close()
})
