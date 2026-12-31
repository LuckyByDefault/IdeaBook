import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { serve, proposal } from './fixture.mjs'
import { chatgptConnection, searchResults } from '../server/chatgpt.mjs'
import { kimiOutput } from '../server/kimi.mjs'
import { verifiedWeb } from '../server/research.mjs'

const setup = { model: 'kimi-k3.2-flash', key: 'sample-kimi-key' }
const results = ['https://example.com/articles', 'https://example.net/ideas'].map((url) => ({
  url,
  title: '复习方法',
  snippet: '用交错练习帮助学生回忆单词的意思。',
}))
const response = (object) => Response.json({ choices: [{ message: { content: JSON.stringify(object) } }] })
const img = { key: 'fig1', name: 'Figure', data: 'data:image/jpeg;base64,AA==' }
const paper = { source: 'Private paper', query: 'public topic', mode: 'research', images: [img] }
test('Kimi handles public search, article, image and final response using only its own credential', async (t) => {
  const requests = []
  let stored = ''
  const app = await serve(
    43214,
    {},
    async (url, opts) => {
      const data = JSON.parse(opts.body)
      requests.push({ url, data, auth: opts.headers.Authorization })
      if (url.endsWith('/tools/fetch')) return Response.json({ markdown: 'Article text', title: 'Article' })
      if (url.endsWith('/tools/search')) return Response.json({ search_results: results })
      return response(proposal)
    },
    {
      kimiVault: async (op, key) => {
        if (op === 'read') return stored
        stored = key || ''
      },
    },
  )
  t.after(app.close)
  assert.equal((await app.call('kimi', { ...setup, model: 'unexpected' })).status, 400)
  await app.call('settings', { key: 'sample-deepseek', model: 'deepseek-flash' })
  const cfg = (await app.call('kimi', { ...setup, persist: true })).value
  assert.ok(cfg.kimiSaved && cfg.configured)
  assert.equal(stored, setup.key)
  assert.ok(!JSON.stringify((await app.call('state')).value).includes(setup.key))
  const article = await app.call('article', { url: 'https://example.org', engine: 'kimi' })
  assert.equal(article.value.content, 'Article text')
  const { value } = await app.call('organize', { ...paper, engine: 'kimi' })
  assert.equal(value.title, proposal.title)
  assert.equal(value.links.length, 2)
  assert.equal(requests.length, 3)
  assert.ok(
    requests.every((r) => r.url.startsWith('https://api.moonshot.cn/v1/') && r.auth === 'Bearer ' + setup.key),
  )
  assert.equal(requests[1].data.text_query, paper.query)
  assert.ok(!JSON.stringify(requests[1]).includes(paper.source))
  assert.equal(requests[2].data.messages[1].content[2].image_url.url, img.data)
  assert.equal(requests[2].data.model, setup.model)
  await app.call('kimi', { model: setup.model, key: '', persist: true })
  assert.equal(stored, '')
  assert.equal((await app.call('organize', { ...paper, engine: 'kimi' })).status, 400)
  assert.equal(requests.length, 3)
})

test('Each model receives only its step. Kimi reads the image, DeepSeek searches and Codex writes', async (t) => {
  const calls = []
  let prompt, cli
  const app = await serve(
    43215,
    { DEEPSEEK_API_KEY: 'sample-deepseek' },
    async (url, opts) => {
      calls.push({ url, data: JSON.parse(opts.body), auth: opts.headers.Authorization })
      if (url.endsWith('/search')) return Response.json({ results })
      return response({ description: '图 fig1 展示趋势' })
    },
    {
      codex: 'test',
      execute(_bin, args, opts, done) {
        cli = { args, env: opts.env }
        return {
          stdin: {
            on() {},
            end(s) {
              prompt = s
              done(null, JSON.stringify(proposal))
            },
          },
        }
      },
    },
  )
  t.after(app.close)
  await app.call('kimi', setup)
  const { value } = await app.call('organize', {
    ...paper,
    engine: 'codex',
    vision: 'kimi',
    searchEngine: 'deepseek',
  })
  assert.equal(value.title, proposal.title)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].auth, 'Bearer sample-deepseek')
  assert.equal(calls[0].data.query, paper.query)
  assert.equal(calls[1].auth, 'Bearer ' + setup.key)
  assert.ok(!JSON.stringify(calls).includes(paper.source))
  assert.ok(!JSON.stringify(cli).includes(paper.source))
  assert.ok(!cli.args.includes('--image'))
  assert.ok(prompt.includes('图 fig1') && prompt.includes(paper.source) && prompt.includes('复习方法'))
  assert.equal((await app.call('state')).value.notes.length, 0)
})

test('Kimi Code only receives text on stdin. Only the search task can call WebSearch', async (t) => {
  const called = []
  const lines = [
    { role: 'assistant', tool_calls: [{ id: 'q', function: { name: 'WebSearch' } }] },
    {
      role: 'tool',
      tool_call_id: 'q',
      content: results
        .map((r) => `Title: ${r.title}\nURL: ${r.url}\nSnippet: ${r.snippet} https://untrusted.example.org/`)
        .join('\n\n---\n\n'),
    },
    {
      role: 'assistant',
      content: JSON.stringify({
        results: [
          ...results.map((x) => ({ ...x, summary: x.snippet })),
          { url: 'https://untrusted.example.org/' },
        ],
      }),
    },
  ]
  const stream = lines.map((x) => JSON.stringify(x)).join('\n')
  assert.deepEqual(
    kimiOutput(stream, true).map((x) => x.url),
    results.map((x) => x.url),
  )
  assert.equal(verifiedWeb(kimiOutput(stream, true)).length, 2)
  assert.throws(() => kimiOutput(stream, false))
  assert.throws(() => kimiOutput(stream.replace('WebSearch', 'Bash'), true))
  const app = await serve(43216, {}, () => assert.fail('Unexpected HTTP request'), {
    kimiCode: 'test-bin',
    kimiExecute(bin, args, opts, done) {
      const agent = readFileSync(args[args.indexOf('--agent-file') + 1], 'utf8')
      assert.equal(args[args.indexOf('--skills-dir') + 1], opts.cwd)
      const web = agent.includes('[WebSearch]')
      called.push({ args, agent, env: opts.env })
      return {
        stdin: {
          on() {},
          end(s) {
            called.at(-1).input = s
            done(null, web ? stream : JSON.stringify({ role: 'assistant', content: JSON.stringify(proposal) }))
          },
        },
      }
    },
  })
  t.after(app.close)
  const cfg = { ...paper, engine: 'kimicode' }
  assert.equal((await app.call('organize', cfg)).status, 400)
  assert.equal(called.length, 0)
  assert.equal((await app.call('organize', { ...cfg, vision: 'skip' })).value.title, proposal.title)
  assert.equal(called.length, 2)
  assert.ok(!called[0].input.includes(paper.source) && called[1].input.includes(paper.source))
  assert.match(called[0].agent, /tools: \[WebSearch\]/)
  assert.match(called[1].agent, /tools: \[\]/)
  for (const { args, env } of called) {
    assert.ok(!args.includes('--yolo') && args.includes('--stdin') && !args.join(' ').includes(paper.source))
    assert.ok(!env.DEEPSEEK_API_KEY && !env.MOONSHOT_API_KEY)
  }
})

test('ChatGPT search uses the live tool and drops URLs absent from tool results', async () => {
  const items = results.map((r) => ({ ...r, summary: r.snippet }))
  const output = [
    { type: 'web_search_call', status: 'completed', action: { sources: results } },
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: JSON.stringify({ results: [...items, { url: 'https://madeup.example.org' }] }),
        },
      ],
    },
  ]
  assert.throws(() => searchResults(output.slice(1)))
  const session = {
    gpt: { models: [{ id: 'test' }], grant: { access_token: 'example' }, expires: Date.now() + 500000 },
  }
  const conn = chatgptConnection({
    request: async (url, opts) => {
      const input = JSON.parse(opts.body)
      assert.deepEqual(input.tools, [{ type: 'web_search' }])
      assert.equal(input.store, false)
      assert.equal(input.tool_choice, 'required')
      return new Response(
        'data: ' +
          JSON.stringify({ type: 'response.completed', response: { status: 'completed', output } }) +
          '\n\n',
      )
    },
  })
  const actual = await conn.chat(session, 'test', 'find', {}, [], new AbortController().signal, true)
  assert.deepEqual(actual, items)
  conn.close()
})

test('Daily ideas can split drafting, search and assessment across providers', async (t) => {
  const calls = []
  const app = await serve(
    43217,
    { DEEPSEEK_API_KEY: 'sample-deepseek', MOONSHOT_API_KEY: setup.key },
    async (url, opts) => {
      calls.push(url)
      if (url.endsWith('/tools/search')) return Response.json({ search_results: results })
      return response({
        title: 'Try review',
        idea: 'Recall a pair of words',
        rationale: 'Note [1]',
        experiment: 'Compare',
        risk: 'Bias',
        query: 'word practice',
        sources: [1],
      })
    },
    {
      codex: 'cli',
      codexModel: async () => 'test-model',
      execute(_bin, args, opts, done) {
        calls.push('codex')
        return {
          stdin: {
            on() {},
            end() {
              done(
                null,
                JSON.stringify({
                  verdict: 'distinct',
                  difference: 'Compare experiences',
                  benefit: 'Practice recall',
                  comparisons: [
                    { index: 1, detail: 'Original' },
                    { index: 2, detail: 'Earlier' },
                  ],
                }),
              )
            },
          },
        }
      },
    },
  )
  t.after(app.close)
  await app.call('change', { action: 'confirm', title: 'Example', content: 'Study', folder: 'Demo' })
  const settings = {
    action: 'configure',
    enabled: false,
    time: '20:00',
    engine: 'deepseek',
    web: 'kimi',
    judge: 'codex',
    folder: '',
  }
  assert.equal((await app.call('daily', { ...settings, judge: 'invalid' })).status, 400)
  assert.equal((await app.call('daily', settings)).status, 200)
  const { value } = await app.call('daily', { action: 'generate' })
  assert.deepEqual(calls, [
    'https://api.deepseek.com/chat/completions',
    'https://api.moonshot.cn/v1/tools/search',
    'codex',
  ])
  assert.equal(value.ideas[0].review.judge, 'codex')
  assert.equal(value.ideas[0].review.service, 'kimi')
  assert.equal(value.ideas[0].review.judgeModel, 'test-model')
})
