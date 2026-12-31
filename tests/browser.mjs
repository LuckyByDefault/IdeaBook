import { chromium } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { serve } from './fixture.mjs'

const app = await serve(43005)
const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p))
let browser, page
try {
  browser = await chromium.launch({ headless: true, executablePath })
  page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  const errors = []
  page.on('pageerror', (e) => {
    console.log(e)
    errors.push(e)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text())
  })
  page.setDefaultTimeout(7500)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const field = (text) => page.getByLabel(text, { exact: true })
  const snap = (name) => page.screenshot({ path: 'test-results/' + name + '.png', fullPage: true })
  const state = async () => (await app.call('state')).value
  await page.goto(app.base)
  const click = async (name) => btn(name).click()
  const picker = page.locator('input[type=file]')
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await field('笔记正文').waitFor()
  await snap('home')
  await click('设置')
  await click('数据')
  await page.getByText('仅使用本机资料（立即生效）').click()
  await page.locator('button.status').filter({ hasText: '仅本机' }).waitFor()
  await click('关闭')
  await page.reload()
  await page.locator('button.status').filter({ hasText: '仅本机' }).click()
  await page.getByText('仅使用本机资料（立即生效）').click()
  await page.locator('button.status').filter({ hasText: '本地存储' }).waitFor()
  await click('关闭')
  assert.equal((await state()).notes.length, 0)
  assert.deepEqual(await field('整理引擎').locator('option').allTextContents(), [
    'DeepSeek',
    'ChatGPT',
    'Codex',
    'Kimi Code',
    'Kimi',
  ])
  await field('整理引擎').selectOption('chatgpt')
  await click('分步选择模型')
  await field('研究助手检索').selectOption('codex')
  await field('图片和 PDF 配图').selectOption('kimi')
  await field('追问后修订').selectOption('kimicode')
  await snap('step-plan')
  await click('应用方案')
  await page.reload()
  assert.equal(await field('整理引擎').inputValue(), 'custom')
  await click('分步选择模型')
  assert.equal(await field('默认服务').inputValue(), 'chatgpt')
  assert.equal(await field('图片和 PDF 配图').inputValue(), 'kimi')
  await page.keyboard.press('Escape')
  await field('整理引擎').selectOption('deepseek')
  await click('分步选择模型')
  assert.equal(await field('研究助手检索').inputValue(), '')
  await page.keyboard.press('Escape')
  await click('设置')
  await field('配置连接').selectOption('kimi')
  await field('Kimi API Key').fill('sample-test-kimi')
  await field('Kimi 模型').selectOption('kimi-k2.5')
  await click('保存设置')
  await page.locator('dialog[open]').waitFor({ state: 'hidden' })
  await click('每日灵感')
  await click('推送设置')
  await field('灵感模型').selectOption('kimicode')
  await field('公开网页查重').selectOption('kimi')
  await field('新意对比与评估').selectOption('chatgpt')
  await click('已开启的灵感步骤全部使用 Kimi Code')
  assert.equal(await field('公开网页查重').inputValue(), 'kimicode')
  assert.equal(await field('新意对比与评估').inputValue(), '')
  await page.keyboard.press('Escape')
  await click('文章链接')
  await page.getByPlaceholder('公众号、今日头条或其他网页链接').fill('https://mp.weixin.qq.com/s/synthetic')
  await btn('提取文章').waitFor()
  await page.getByText(/无需 DeepSeek 密钥/).waitFor()
  await page.keyboard.press('Escape')
  const repo = { name: 'sample/reading', url: 'https://github.com/sample/reading', summary: '读书卡片' }
  await page.route('**/api/github', (route) => {
    const { action } = route.request().postDataJSON()
    return route.fulfill({
      json:
        action === 'local'
          ? { login: 'sample', repos: [{ ...repo, private: true }], files: 1, updated: Date.now() }
          : action === 'preview'
            ? { ...repo, private: true, text: '每次复习一组单词。' }
            : action === 'lookup'
              ? {
                  login: 'sample',
                  count: 1,
                  matched: 1,
                  ticket: 'sample',
                  results: [{ ...repo, private: true, excerpt: '本地阅读资料' }],
                }
              : {
                  repos: [repo],
                  code: [
                    {
                      name: 'sample/reading/cards.ts',
                      url: repo.url + '/blob/main/cards.ts',
                      summary: 'const cards = []',
                    },
                  ],
                },
    })
  })
  await click('GitHub')
  await click('我的全部仓库')
  const card = page.locator('.github-view .result').first()
  await card.click()
  await page.getByText('每次复习一组单词。').waitFor()
  await click('返回')
  await click('他人的公开代码')
  await field('公开项目检索词').fill('flashcard study')
  await click('搜索公开项目和代码')
  await page.locator('.github-view .result').filter({ hasText: 'cards.ts' }).click()
  await page.getByText(/const cards =/).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await field('笔记正文').inputValue(), '')
  await click('知识库问答')
  await field('问答模型').selectOption('kimi')
  await page.getByText('包含我的全部 GitHub 仓库（含私有）').click()
  await page.getByPlaceholder('搜索笔记、项目和 README').fill('阅读')
  await click('查找资料')
  await btn('确认发送 0 份给 Kimi').waitFor()
  assert.ok(await btn('确认发送 0 份给 Kimi').isDisabled())
  await page.getByText('sample/reading · 私有').click()
  await page.getByText('查看将要发送的摘录').click()
  await btn('确认发送 1 份给 Kimi').waitFor()
  await snap('local-catalog')
  await page.getByText('包含我的全部 GitHub 仓库（含私有）').click()
  await field('问答模型').selectOption('deepseek')
  await click('关闭')
  await page.setViewportSize({ width: 390, height: 800 })
  await click('GitHub')
  await click('我的全部仓库')
  await card.waitFor()
  await fits()
  await snap('github-mobile')
  await card.click()
  await click('添加到草稿')
  assert.match(await field('笔记正文').inputValue(), /每次复习/)
  assert.equal((await state()).notes.length, 0)
  await page.unroute('**/api/github')
  page.once('dialog', (d) => d.accept())
  await page.reload()
  await field('笔记正文').waitFor()
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits()
    await snap('home-' + width)
  }
  await click('打开侧栏')
  await click('新建笔记')
  await field('笔记正文').fill('周五读书会筹备。需要联系图书馆。')
  await click('AI 整理')
  await click('使用本地规则')
  await field('补充回答').waitFor()
  await fits()
  assert.equal((await state()).notes.length, 0)
  await field('目录').fill('活动/读书会')
  await click('确认保存')
  await btn('分享').waitFor()
  await fits()
  await page.setViewportSize({ width: 1280, height: 800 })
  await click('新建笔记')
  await field('笔记正文').fill('周五读书会筹备，原始记录单独留存')
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 80
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#f0edff'
    ctx.fillRect(0, 0, 240, 80)
    ctx.fillStyle = '#704dcc'
    ctx.font = '24px sans-serif'
    ctx.fillText('图书馆 · 周五', 36, 50)
    const png = await new Promise((resolve) => canvas.toBlob(resolve))
    const dt = new DataTransfer()
    dt.items.add(new File([png], '截图.png', { type: 'image/png' }))
    document
      .querySelector('textarea')
      .dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await page.locator('.clip img').waitFor()
  await click('AI 整理')
  await field('DeepSeek API Key').fill('sk-test-ideabook')
  await click('连接 DeepSeek')
  await click('开始整理')
  await page.getByText('有多少位参加者？').waitFor()
  await snap('preview')
  await page.getByText('同时保存整理前的文字', { exact: false }).click()
  await field('补充回答').fill('五位')
  await click('继续整理')
  await page.getByText('五位读者', { exact: true }).waitFor()
  assert.equal((await state()).notes.length, 1)
  await click('确认保存')
  await btn('分享').waitFor()
  await snap('reader')
  assert.match((await state()).notes[0].extra.record, /单独留存/)
  assert.equal((await state()).notes.length, 2)
  const peer = await browser.newPage()
  await peer.goto(app.base)
  await peer.locator('.nav-note').first().waitFor()
  await peer.locator('.nav-note').filter({ hasText: '周五读书会筹备' }).last().click()
  await peer.getByRole('button', { name: '编辑', exact: true }).click()
  await click('编辑')
  await field('笔记标题').fill('读书会筹备 · 周五')
  await click('确认保存')
  await peer.getByText('读书会筹备 · 周五', { exact: true }).waitFor({ timeout: 4000 })
  await peer.getByText('转为新笔记').waitFor({ timeout: 4000 })
  await peer.getByText('转为新笔记').click()
  await peer.getByRole('button', { name: '确认保存' }).waitFor()
  await peer.close()
  await click('历史版本')
  await page.locator('summary').first().waitFor()
  await click('关闭')
  await click('知识库问答')
  await page.getByPlaceholder('想从笔记中了解什么？').fill('读书会时间')
  await click('提问')
  await page.getByText('周五举行 [1]').waitFor()
  await click('关闭')
  await click('整理回顾')
  await btn('预览合并').last().waitFor()
  await page.locator('dialog').getByText('预览合并').first().click()
  await btn('确认合并').waitFor()
  await snap('merge')
  page.once('dialog', (d) => d.accept())
  await click('确认合并')
  await btn('分享').waitFor()
  assert.equal((await state()).notes.filter((n) => !n.deleted).length, 1)
  await click('回收站')
  await click('恢复笔记')
  await page.getByText('回收站是空的').waitFor()
  await click('关闭')
  await page.locator('.nav-note').filter({ hasText: '读书会筹备 · 周五' }).first().click()
  const download = async (name, ext) => {
    const path = 'test-results/export.' + ext
    const promise = page.waitForEvent('download', { timeout: 15000 })
    await click(name)
    const f = await promise
    await f.saveAs(path)
    const data = readFileSync(path)
    assert.ok(data.byteLength > 150)
    console.log(ext, data.byteLength)
    return data
  }
  for (const [name, ext] of [
    ['PDF 文档', 'pdf'],
    ['导出长图', 'png'],
    ['Word 文档', 'docx'],
    ['单文件网页', 'html'],
    ['Markdown', 'md'],
  ]) {
    await click('分享')
    const data = await download(name, ext)
    if (ext === 'pdf') assert.ok(data.toString('utf8', 0, 4) === '%PDF')
    if (ext === 'md' || ext === 'html') {
      assert.match(data.toString(), /data:image\/png/)
      assert.ok(!data.toString().includes('单独留存'))
    }
  }
  await click('本地存储')
  await download('导出全部笔记 ZIP', 'zip')
  await click('关闭')
  await click('新建笔记')
  await picker.setInputFiles('test-results/export.pdf')
  await page.locator('.clip img').first().waitFor()
  await picker.setInputFiles('test-results/export.docx')
  await page.waitForFunction(() => document.querySelector('textarea').value.includes('五位读者'))
  await click('文章链接')
  await page.getByPlaceholder('公众号、今日头条或其他网页链接').fill('https://example.org/abc')
  await click('提取文章')
  await page.waitForFunction(() => document.querySelector('textarea').value.includes('这次活动地点在图书馆'))
  let media = true
  try {
    execFileSync('ffmpeg', ['-version'], { windowsHide: true })
  } catch {
    media = false
  }
  if (media) {
    const path = app.data + '/video.mp4'
    execFileSync(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=320x240:rate=10',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=200',
        '-t',
        '4',
        '-pix_fmt',
        'yuv420p',
        path,
      ],
      { windowsHide: true },
    )
    await picker.setInputFiles(path)
    await page.getByText(/发送音轨至 DeepSeek/).click()
    await click('开始导入')
    await page.waitForFunction(() => document.querySelector('textarea').value.includes('音频转写内容'))
    assert.ok((await page.locator('.clip img').count()) >= 3)
  }
  await snap('imports')
  await page.getByTitle('整理模式', { exact: true }).click()
  await page.getByText('研究助手').click()
  await click('AI 整理')
  assert.equal(await field('本次读图').inputValue(), 'deepseek')
  await field('本次读图').selectOption('skip')
  await field('本次联网检索').selectOption('kimi')
  await snap('step-confirm')
  await page.route(
    '**/api/organize',
    (route) => route.fulfill({ status: 422, json: { stage: 'search', error: '未收到联网检索完成记录' } }),
    { times: 1 },
  )
  await click('开始整理')
  await btn('只整理已有材料').waitFor()
  await click('更换检索服务')
  assert.equal(await field('本次读图').inputValue(), 'skip')
  assert.equal(await field('本次联网检索').inputValue(), 'kimi')
  const researchRequest = page.waitForRequest((r) => r.url().endsWith('/api/organize'))
  await click('开始整理')
  const requestData = (await researchRequest).postDataJSON()
  assert.equal(requestData.searchEngine, 'kimi')
  assert.equal(requestData.engine, 'deepseek')
  assert.equal(requestData.images.length, 0)
  await field('补充回答').waitFor()
  await page.locator('.refs a').filter({ hasText: '图书馆' }).first().waitFor()
  await btn('更新此篇').first().click()
  await page.getByText(/新旧内容已放入草稿/).waitFor()
  await page.getByTitle('整理模式', { exact: true }).click()
  await page.locator('.mode .popup').getByText('思维辅助').click()
  await click('AI 整理')
  await page.getByText(/本次草稿已包含/).waitFor()
  const payload = () =>
    page.waitForRequest((req) => req.url().endsWith('/api/organize')).then((req) => req.postDataJSON())
  const mergeRequest = payload()
  await click('开始整理')
  const merged = await mergeRequest
  assert.ok(merged.merge && !merged.includeLibrary && merged.source.includes('补充资料'))
  await field('补充回答').fill('五位')
  const followup = payload()
  await click('继续整理')
  assert.ok((await followup).merge)
  await page.getByText('五位读者', { exact: true }).last().waitFor()
  assert.equal((await state()).notes.filter((n) => !n.deleted).length, 2)
  await click('设置')
  await click('整理规范')
  await field('整理规范').fill('按主题列出事实和建议。')
  await click('提醒')
  await page.locator('input[type=time]').fill('21:30')
  await click('保存设置')
  await page.locator('dialog[open]').waitFor({ state: 'hidden' })
  assert.equal((await state()).prefs.time, '21:30')
  page.once('dialog', (d) => d.accept())
  await click('新建笔记')
  await field('整理引擎').selectOption('chatgpt')
  await field('笔记正文').fill('只在本地测试')
  await click('AI 整理')
  await btn('使用 ChatGPT 继续').waitFor()
  await page.route('**/api/chatgpt/check', (route) => route.fulfill({ json: { ok: true } }))
  await click('检测连接')
  await page.getByText(/身份服务和模型接口可达/).waitFor()
  await snap('model-choice')
  await click('本地授权')
  await page.getByPlaceholder('笔记库专用密码，至少 10 个字符').fill('local-test-secret')
  await page.getByPlaceholder('再次输入专用密码').fill('local-test-secret')
  await click('启用本地智能体接口')
  await btn('关闭本地智能体接口').waitFor()
  await snap('local-access')
  await click('完成')
  assert.equal((await app.call('state')).status, 401)
  const ask = async () =>
    fetch(app.base + '/api/agent/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-IdeaBook': 'local-mcp' },
      body: JSON.stringify({ client: 'Kimi Code', purpose: '整理读书会记录', query: '读书会' }),
    }).then((r) => r.json())
  const answer = ask()
  const boxes = page.locator('.grant-list input[type=checkbox]')
  await boxes.first().waitFor()
  assert.equal(await boxes.count(), 2)
  assert.equal(await page.locator('.grant-list :checked').count(), 0)
  await boxes.first().check()
  await boxes.last().check()
  await snap('agent-request')
  await click('仅允许本次（2）')
  const sent = await answer
  assert.equal(sent.notes.length, 2)
  assert.deepEqual(Object.keys(sent.notes[0]), ['title', 'content'])
  await page.locator('.grant-list').waitFor({ state: 'hidden' })
  const second = ask()
  await boxes.first().waitFor()
  assert.equal(await page.locator('.grant-list :checked').count(), 0)
  await click('拒绝')
  assert.ok((await second).error)
  assert.equal(await field('笔记正文').inputValue(), '只在本地测试')
  await field('笔记正文').fill('')
  await page.reload()
  await field('笔记正文').waitFor()
  assert.equal(await page.locator('.nav-note').count(), 2)
  assert.deepEqual(errors, [])
  console.log('Browser checks passed, video tested:', media)
} catch (e) {
  if (page) {
    console.log((await page.locator('body').innerText()).slice(-1000))
    await page.screenshot({ path: 'test-results/failure.png', fullPage: true })
  }
  throw e
} finally {
  await browser?.close()
  await app.close()
}
