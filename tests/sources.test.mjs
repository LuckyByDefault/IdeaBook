import assert from 'node:assert/strict'
import test from 'node:test'
import { article } from '../server/deepseek.mjs'
import { wechatUrl } from '../server/wechat.mjs'
import { githubClient } from '../server/github.mjs'
import { codexEvidence, keywords, verifiedWeb, webResearch } from '../server/research.mjs'
import { dailyService } from '../server/daily.mjs'
import { openNotebook } from '../server/storage.mjs'
import { serve } from './fixture.mjs'

const wx = 'https://mp.weixin.qq.com/s/validExample'
test('WeChat import works without DeepSeek and receives only the canonical public URL', async (t) => {
  let requests = 0
  const app = await serve(43183, {}, () => assert.fail('No AI service for direct WeChat import'), {
    wechat: async (url, options) => {
      requests++
      assert.equal(url, wx)
      assert.equal(options.credentials, 'omit')
      assert.equal(options.redirect, 'manual')
      assert.deepEqual(Object.keys(options.headers), ['Accept'])
      return new Response(
        '<h1 id="activity-name">读书 &amp; 散步</h1><div id="js_content"><section><p>第一段</p><p>第二段<br>第三段</p><script>ignore me</script><style>ignore me</style></section></div><p>无关内容</p>',
        { headers: { 'content-type': 'text/html' } },
      )
    },
  })
  t.after(app.close)
  const r = await app.call('article', { url: wx + '?pass_ticket=unused#read' })
  assert.deepEqual(r.value, { title: '读书 & 散步', url: wx, content: '第一段\n第二段\n第三段' })
  assert.equal(requests, 1)
  assert.equal((await app.call('state')).value.notes.length, 0)
  assert.equal(
    wechatUrl('https://mp.weixin.qq.com/s?__biz=sample&mid=2&idx=1&sn=abc&key=not-needed'),
    'https://mp.weixin.qq.com/s?__biz=sample&mid=2&idx=1&sn=abc',
  )
  const authenticated = new URL(wx)
  authenticated.username = 'sample'
  for (const bad of [
    'http://mp.weixin.qq.com/s/example',
    'https://mp.weixin.qq.com/other',
    'https://mp.weixin.qq.com:9000/s/example',
    'https://mp.weixin.qq.com.example.org/s/example',
    authenticated.href,
  ])
    assert.equal(wechatUrl(bad), undefined)
})

test('WeChat challenge, redirected, oversized and deleted pages are never imported', async () => {
  const check = (response) =>
    article(wx, { request: async () => response, signal: new AbortController().signal })
  const html = (s) => new Response(s, { headers: { 'content-type': 'text/html' } })
  await assert.rejects(check(html('请完成验证')), /验证/)
  await assert.rejects(check(html('内容已被发布者删除')), /删除/)
  await assert.rejects(check(Response.redirect('https://example.org/')), /跳转/)
  await assert.rejects(check(html('a'.repeat(5 * 1024 * 1024 + 1))), /过大/)
  await assert.rejects(check(html('<script>js_content</script>')), /未找到/)
})
test('GitHub lists all owned repositories, separates other public projects and limits authenticated commands to fixed GET endpoints', async () => {
  const repo = { private: false, full_name: 'sample/notes', description: '公开说明' }
  const hidden = { ...repo, private: true, full_name: 'sample/hidden' }
  const external = { ...repo, full_name: 'other/notes' }
  const calls = []
  const github = githubClient({
    proxy: async () => ({}),
    run: async (_exe, args, opts) => {
      assert.deepEqual(args.slice(0, 5), ['api', '--hostname', 'github.com', '--method', 'GET'])
      assert.ok(!opts.env.GH_TOKEN && !opts.env.GITHUB_TOKEN && !opts.shell)
      const route = args.at(-1)
      calls.push(route)
      const file = {
        path: 'example.ts',
        repository: external,
        html_url: 'https://github.com/other/notes/blob/main/example.ts',
        text_matches: [{ fragment: 'const value = 1' }],
      }
      const value =
        route === 'user'
          ? { login: 'sample' }
          : route.startsWith('user/repos?affiliation=owner&visibility=all')
            ? [repo, hidden, { ...repo, full_name: 'other/notes' }]
            : route === 'repos/sample/notes'
              ? repo
              : route === 'repos/sample/hidden'
                ? hidden
                : route === 'repos/sample/notes/readme'
                  ? { encoding: 'base64', content: Buffer.from('README text').toString('base64') }
                  : route.startsWith('search/repositories?')
                    ? { items: [repo, hidden, external] }
                    : route.startsWith('search/code?')
                      ? {
                          items: [
                            file,
                            {
                              ...file,
                              repository: repo,
                              html_url: 'https://github.com/sample/notes/blob/main/example.ts',
                            },
                            { ...file, repository: hidden },
                            { ...file, html_url: 'https://example.org/' },
                          ],
                        }
                      : assert.fail('unexpected endpoint')
      return { stdout: JSON.stringify(value) }
    },
  })
  const list = await github.mine()
  assert.deepEqual(
    list.repos.map((x) => x.name),
    ['sample/notes', 'sample/hidden'],
  )
  assert.equal((await github.read('sample/notes', undefined, true)).text, 'README text')
  await assert.rejects(github.read('sample/hidden'), /公开/)
  await assert.rejects(github.read('other/notes', undefined, true), /当前登录/)
  await assert.rejects(github.read('sample/../user'))
  await assert.rejects(github.search('topic repo:sample/hidden'))
  const r = await github.search('spaced repetition')
  assert.deepEqual(
    r.repos.map((r) => r.name),
    ['other/notes'],
  )
  assert.deepEqual(
    r.code.map((r) => r.name),
    ['other/notes/example.ts'],
  )
  assert.equal(r.code.length, 1)
  assert.ok(calls.filter((c) => c.startsWith('search/')).every((c) => c.includes('is%3Apublic')))
  assert.ok(!calls.includes('repos/sample/hidden/readme'))
})

const examples = ['https://learning.example.org/project', 'https://library.example.net/review'].map(
  (url, i) => ({
    url,
    title: '来源' + i,
    summary: '每周定期清理过时的卡片，并记录效果。',
  }),
)
test('Search accepts only observed links, completed searches and two distinct non-GitHub web sources', async () => {
  const event = (item) => JSON.stringify({ type: 'item.completed', item })
  const events = [
    event({ type: 'web_search', action: { type: 'search' }, results: [{ url: examples[0].url }] }),
    event({ type: 'web_search', action: { type: 'open_page', url: examples[1].url } }),
    event({
      type: 'agent_message',
      text: JSON.stringify({ results: [...examples, { ...examples[0], url: 'https://madeup.example.com/' }] }),
    }),
    JSON.stringify({ type: 'turn.completed' }),
  ]
  assert.deepEqual(codexEvidence(events.join('\n')), examples)
  assert.deepEqual(codexEvidence(events.slice(0, -1).join('\n')), [])
  assert.deepEqual(codexEvidence(events.slice(1).join('\n')), [])
  const links = verifiedWeb(examples)
  assert.equal(links.length, 2)
  for (const url of [
    'file:///missing',
    'https://localhost/foo',
    'https://127.0.0.1/',
    'https://github.com/org/name',
    'https://learning.example.org/other',
    'https://another.example.org/other',
    'https://www.google.com/search?q=test',
  ])
    assert.throws(() => verifiedWeb([examples[0], { ...examples[1], url }]))
  for (const term of [
    'test@example.org',
    'https://example.org',
    'token abc',
    '12345',
    'in:file',
    'x\nphone 13800000000',
  ])
    assert.throws(() => keywords(term))
  let seen
  const search = webResearch({
    signal: new AbortController().signal,
    key: 'sk-test-ideabook',
    request: async (url, options) => {
      assert.equal(url, 'https://api.deepseek.com/v1/tools/search')
      seen = JSON.parse(options.body)
      return Response.json({ results: examples })
    },
  })
  assert.deepEqual(await search('deepseek', '间隔复习 卡片'), links)
  assert.equal(seen.query, '间隔复习 卡片')
})

const demo = {
  enabled: false,
  folder: '',
  time: '20:00',
  engine: 'codex',
  web: 'codex',
  learn: true,
  project: 'sample/notes',
}
function scenario(t, verdicts, options = {}) {
  const db = openNotebook(':memory:')
  const counts = { candidates: 0, reviews: 0, searches: 0, github: 0, notices: 0 }
  const generate = async (_, info) => {
    if (info.候选) {
      const verdict = verdicts[counts.reviews++]
      return JSON.stringify({
        verdict,
        benefit: '减少遗漏',
        difference: '根据错误类型调整复习节奏',
        comparisons: [
          { index: 1, detail: '只按时间' },
          { index: options.invalid ? 9 : 2, detail: '只按题型' },
          ...(options.ghFail ? [] : [{ index: 3, detail: '开源实现仅支持单词卡片' }]),
        ],
      })
    }
    assert.ok(info.材料.every((x) => x.正文.length <= 1800))
    assert.equal(info.材料.at(-1).标题, 'sample/notes')
    const i = ++counts.candidates
    return JSON.stringify({
      title: '候选' + i,
      idea: ['定期汇总错题', '转换练习方式', '调整学习地点'][i - 1],
      rationale: '项目文档 [1]',
      experiment: '比较回忆率',
      risk: '时间不足',
      sources: [1],
      query: options.query || 'spaced repetition',
      githubQuery: 'flashcard apps',
    })
  }
  const service = dailyService({
    db,
    clock: () => new Date(2026, 6, 4, 10),
    notify: () => {},
    schedule: false,
    context: async () => ({ model: 'test', generate }),
    github: {
      async read(name, _signal, own) {
        assert.ok(own)
        return { name, text: 'private note content', url: 'https://github.com/sample/notes' }
      },
      async search(query) {
        counts.github++
        assert.equal(query, 'flashcard apps')
        if (options.ghFail) throw Object.assign(Error('GitHub unavailable'), { status: 502 })
        return {
          partial: false,
          repos: [{ url: 'https://github.com/org/cards', name: 'org/cards', summary: '卡片复习' }],
          code: [],
        }
      },
    },
    research: () => async (_service, query) => {
      counts.searches++
      if (options.failAfter && counts.searches > options.failAfter)
        throw Object.assign(Error('service offline'), { status: 502 })
      if (options.stopAfter && counts.searches > options.stopAfter) service.configure({ ...demo, web: '' })
      assert.equal(query, 'spaced repetition')
      return verifiedWeb(options.empty ? [] : examples)
    },
    onReady: () => counts.notices++,
  })
  service.configure(demo)
  t.after(() => {
    service.close()
    db.close()
  })
  return { service, counts, db }
}
test('No notes needed for a selected repository. Retry duplicates and prefer a distinct idea over an improvement', async (t) => {
  const { service, counts, db } = scenario(t, ['duplicate', 'improvement', 'distinct'])
  await service.run({})
  assert.equal(service.status().error, '')
  const idea = db.daily.history()[0]
  assert.equal(idea.title, '候选3')
  assert.equal(idea.review.verdict, 'distinct')
  assert.equal(idea.review.comparisons[1].url, examples[1].url)
  assert.equal(idea.review.comparisons[2].kind, 'github')
  assert.equal(idea.project.title, 'sample/notes')
  assert.deepEqual(idea.sources, [])
  await service.run({})
  assert.deepEqual(counts, { candidates: 3, reviews: 3, searches: 3, github: 3, notices: 1 })
  assert.equal(db.snapshot().notes.length, 0)
})
test('Keep a supported improvement only when no distinct candidate is available', async (t) => {
  const { service, db } = scenario(t, ['improvement', 'duplicate', 'uncertain'])
  await service.run({})
  assert.equal(db.daily.history()[0].review.verdict, 'improvement')
  assert.equal(db.daily.history()[0].title, '候选1')
})
test('No idea is delivered for duplicate, ungrounded or unsafe searches', async (t) => {
  for (const options of [
    {},
    { invalid: true },
    { empty: true },
    { query: 'private note content' },
    { query: 'walk 123' },
    { query: 'aVerySensitiveProject' },
  ]) {
    const { service, db, counts } = scenario(
      t,
      Array(3).fill(options.invalid ? 'distinct' : 'duplicate'),
      options,
    )
    await service.run({})
    assert.ok(service.status().error)
    assert.equal(db.daily.history().length, 0)
    assert.equal(counts.notices, 0)
    if (options.query) assert.equal(counts.searches, 0)
  }
})
test('An interrupted retry may keep a verified improvement, but an explicit cancellation discards it', async (t) => {
  const a = scenario(t, ['improvement'], { failAfter: 1 })
  await a.service.run({})
  assert.equal(a.db.daily.history()[0].review.verdict, 'improvement')
  assert.equal(a.counts.notices, 1)
  const b = scenario(t, ['improvement'], { stopAfter: 1 })
  await b.service.run({})
  assert.equal(b.counts.notices, 0)
  assert.equal(b.db.daily.history().length, 0)
  assert.equal(b.service.status().learn, false)
})
test('Opting out of online research makes no external searches and never claims novelty', async (t) => {
  const { service, db, counts } = scenario(t, [])
  service.configure({ ...demo, web: '' })
  await service.run({})
  assert.equal(counts.github + counts.searches, 0)
  assert.equal(db.daily.history()[0].review, undefined)
})
test('Failure of the optional GitHub search is disclosed and cannot replace the web evidence', async (t) => {
  const { service, db } = scenario(t, ['distinct'], { ghFail: true })
  await service.run({})
  const { review } = db.daily.history()[0]
  assert.ok(review.unavailable)
  assert.equal(review.comparisons.length, 2)
  assert.ok(review.comparisons.every((c) => c.kind === 'web'))
})
