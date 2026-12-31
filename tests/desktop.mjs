import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join, dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { openNotebook } from '../server/storage.mjs'
import { dateKey } from '../server/daily.mjs'

const staging = process.env.IDEABOOK_TEST_EXE ? null : await mkdtemp(join(tmpdir(), 'ideabook-client-'))
const executablePath = resolve(process.env.IDEABOOK_TEST_EXE || join(staging, 'IdeaBook.exe'))
await mkdir('test-results', { recursive: true })
const root = await mkdtemp(resolve('test-results', 'client-'))
const env = { ...process.env, IDEABOOK_DESKTOP_HOME: root }
for (const k of [
  'APP_PASSWORD',
  'DEEPSEEK_API_KEY',
  'MOONSHOT_API_KEY',
  'KIMI_CODE_BIN',
  'NUTSTORE_PASSWORD',
  'NUTSTORE_EMAIL',
  'ELECTRON_RUN_AS_NODE',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NODE_USE_ENV_PROXY',
])
  delete env[k]
const port = 43171
await writeFile(join(root, 'workspace.json'), JSON.stringify({ port, autoCheck: false }))
const live = process.env.IDEABOOK_TEST_MODEL === '1'
let app, child
try {
  if (staging) await cp(resolve('release/windows/win-unpacked'), staging, { recursive: true })
  const folder = join(root, 'data')
  await mkdir(folder)
  const db = openNotebook(join(folder, 'ideabook.sqlite'))
  const seed = (title, content) => db.mutate('confirm', { title, content, folder: '社区活动' })
  const id = seed(
    '读书会的沉默时间',
    '分享时总是同样三个人开口。会后的匿名提问箱却每次都能收到十多个很好的问题。',
  )
  const b = seed(
    '展览的投票贴纸',
    '参观者可以给喜欢的作品贴圆点。我们发现只给每人两张贴纸，会让人仔细观察每一件作品。',
  )
  if (!live)
    db.daily.put(dateKey(new Date()), {
      title: '用两枚贴纸选出下一场读书会的开场问题',
      idea: '把匿名提问贴在墙上，让每人用两枚贴纸投票，先讨论得票最多的问题。',
      rationale: '匿名提问箱让更多人开口 [1]，有限的票数则鼓励认真挑选 [2]。',
      experiment: '下次用前十分钟试一次，记录首次发言的人数，和上一场比较。',
      risk: '只看票数可能漏掉重要的小众问题。',
      model: 'test',
      engine: 'codex',
      review: {
        service: 'codex',
        query: 'dot voting',
        ghQuery: '',
        attempt: 2,
        partial: false,
        verdict: 'improvement',
        difference: '把有限投票用于匿名提问。',
        benefit: '让更多读者参与讨论。',
        comparisons: [
          {
            kind: 'web',
            title: '匿名提问',
            url: 'https://example.org/questions',
            detail: '已有方法收集问题。',
          },
          { kind: 'web', title: '贴纸投票', url: 'https://example.net/dots', detail: '已有方法帮助选题。' },
        ],
      },
      sources: [
        { id, version: 1, title: db.find(id).title, index: 1 },
        { id: b, version: 1, title: db.find(b).title, index: 2 },
      ],
    })
  db.close()
  const adapter = join(dirname(executablePath), 'resources', 'mcp.mjs')
  child = spawn(executablePath, [adapter, String(port)], {
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n')
  const reply = await Promise.race([
    lines.next(),
    new Promise((_, fail) => setTimeout(() => fail(Error('MCP timeout')), 12000).unref()),
  ])
  assert.equal(JSON.parse(reply.value).result.tools[0].name, 'request_notes')
  child.stdin.end()
  console.log('Desktop stdio MCP passed')
  app = await electron.launch({ executablePath, env, args: [], timeout: 35000 })
  const win = await app.firstWindow({ timeout: 25000 })
  win.setDefaultTimeout(12000)
  const errors = []
  win.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => win.getByRole('button', { name, exact: true })
  await win.locator('.daily-nav').waitFor()
  assert.equal(await win.evaluate(() => typeof window.ideaDesktop?.authorize), 'function')
  const { version } = JSON.parse(await readFile('package.json', 'utf8'))
  assert.equal(await win.evaluate(() => window.ideaDesktop.version), version)
  assert.equal(await win.evaluate(() => typeof window.ideaDesktop.checkUpdates), 'function')
  assert.ok((await readdir(join(folder, 'backups'))).some((name) => name.endsWith('.sqlite')))
  await win.locator('button.status').click()
  await button('检查更新').waitFor()
  await win.keyboard.press('Escape')
  assert.equal(await win.evaluate(() => typeof window.require), 'undefined')
  await win.locator('.daily-nav').click()
  if (live) await button('生成今日灵感').click()
  await win.locator('.daily .idea h2,.daily [role=alert]').first().waitFor({ timeout: 235000 })
  if (await win.locator('.daily [role=alert]').count())
    throw Error(await win.locator('.daily [role=alert]').first().innerText())
  await win.screenshot({
    path: resolve(live ? 'test-results/daily-live.png' : 'test-results/daily-desktop.png'),
  })
  console.log('Idea:', await win.locator('.idea h2').innerText())
  const state = () => win.evaluate(async () => await (await fetch('/api/state')).json())
  const data = await state()
  assert.equal(data.ideas.length, 1)
  assert.equal(data.notes.length, 2)
  assert.ok(data.settings.mcp.args.includes(adapter))
  assert.equal(data.settings.mcp.env.ELECTRON_RUN_AS_NODE, '1')
  if (!live) {
    await win.getByText('基于已有做法的改进').waitFor()
    assert.deepEqual(await win.locator('.idea-review a').evaluateAll((links) => links.map((a) => a.href)), [
      'https://example.org/questions',
      'https://example.net/dots',
    ])
  }
  await button('推送设置').click()
  assert.equal(await win.getByLabel('灵感推送时间').inputValue(), '20:00')
  assert.equal(await win.getByLabel('公开网页查重').inputValue(), '')
  await button('从 GitHub 选择').waitFor()
  await win.screenshot({ path: resolve('test-results/daily-options.png') })
  await button('返回').click()
  await button('转为笔记草稿').click()
  await button('确认保存').waitFor()
  assert.equal((await state()).notes.length, 2)
  await button('确认保存').click()
  await button('分享').waitFor()
  assert.equal((await state()).notes.length, 3)
  if (!live) {
    const note = (await state()).notes.find((n) => n.title === data.ideas[0].title)
    assert.equal(note.extra.links.length, 2)
    assert.match(note.content, /把有限投票用于匿名提问/)
    assert.ok(note.content.includes('https://example.net/dots'))
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false)
  assert.deepEqual(errors, [])
  console.log('Packaged desktop, isolated storage, preview, tray hide passed. Live model:', live)
} finally {
  if (child && child.exitCode === null) child.kill()
  if (app) await app.close()
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  if (staging) await rm(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
