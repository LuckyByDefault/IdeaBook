import { reminder, similar, due } from '../src/model.ts'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { createNotebookServer } from '../server/index.mjs'
import { openNotebook } from '../server/storage.mjs'
import { organize } from '../server/deepseek.mjs'
import { serve, proposal, mockProvider } from './fixture.mjs'

test('DeepSeek previews and follow-up requests do not save until confirmed', async (t) => {
  let calls = 0
  const app = await serve(43001, {}, (url, options) => {
    calls++
    assert.equal(url, 'https://api.deepseek.com/chat/completions')
    assert.equal(options.headers.Authorization, 'Bearer sk-test-ideabook')
    const request = JSON.parse(options.body)
    assert.equal(request.model, 'deepseek-flash')
    assert.equal(request.response_format.type, 'json_object')
    assert(!options.body.includes('竹林和溪谷'))
    return mockProvider(url, options)
  })
  t.after(app.close)
  const { call } = app
  const first = (await call('state')).value
  assert.equal(first.notes.length, 0)
  assert.equal((await call('organize', { source: '周五办读书会' })).status, 400)
  const config = await call('settings', { model: 'deepseek-flash', key: 'sk-test-ideabook' })
  assert.equal(config.value.session, true)
  assert(!JSON.stringify(config).includes('sk-test-ideabook'))
  const initial = { source: '周五办读书会' }
  const draft = (await call('organize', initial)).value
  assert.deepEqual(draft, proposal)
  const refined = (await call('organize', { ...initial, draft, feedback: '五位' })).value
  assert.match(refined.content, /五位/)
  assert.equal(calls, 2)
  assert.deepEqual((await call('state')).value.notes, first.notes)
  assert.deepEqual((await call('state')).value.folders, first.folders)
  const confirmed = (await call('change', { action: 'confirm', ...refined })).value
  assert.equal(confirmed.notes.length, 1)
  assert.equal(confirmed.folders.length, 1)
  const disk = openNotebook(app.data + '/ideabook.sqlite')
  assert.deepEqual(
    disk.snapshot().notes.map((n) => n.id),
    confirmed.notes.map((n) => n.id),
  )
  disk.close()
})

test('editing, conflict handling, trash, history and folder management', async (t) => {
  const { call, close } = await serve(43002)
  t.after(close)
  const mutate = async (action, data = {}) => call('change', { action, ...data })
  assert.equal((await mutate('confirm', { title: '未完成', folder: '目录', content: '  ' })).status, 400)
  const { notes, folders } = (await mutate('confirm', proposal)).value
  const note = notes[0]
  const changes = { ...note, folder: folders[0].name, title: '新标题' }
  assert.equal((await mutate('confirm', changes)).status, 200)
  assert.equal((await mutate('confirm', changes)).status, 409)
  assert.equal((await call('history/' + note.id)).value[0].title, proposal.title)
  assert.equal((await mutate('purge', { id: note.id, version: 2 })).status, 409)
  assert.equal((await mutate('star', { id: note.id, version: 2 })).value.notes[0].starred, 1)
  assert.ok((await mutate('trash', { id: note.id, version: 3 })).value.notes[0].deleted)
  assert.equal((await mutate('deleteFolder', { id: folders[0].id })).status, 409)
  assert.equal((await mutate('restore', { id: note.id, version: 4 })).value.notes[0].deleted, 0)
  await mutate('trash', { id: note.id, version: 5 })
  assert.equal((await mutate('purge', { id: note.id, version: 6 })).value.notes.length, 0)
  assert.equal((await mutate('deleteFolder', { id: folders[0].id })).status, 200)
})

test('workspace auth, login, origin checks, logout and public deployment guard', async (t) => {
  const env = { APP_PASSWORD: 'correct-test-password' }
  await assert.rejects(createNotebookServer({ HOST: '0.0.0.0' }), /APP_ORIGIN/)
  const { call, close, base } = await serve(43003, env)
  t.after(close)
  assert.equal((await call('state')).status, 401)
  assert.equal((await call('login', { password: 'no' })).status, 401)
  assert.equal((await call('login', { password: env.APP_PASSWORD })).status, 200)
  assert.equal((await call('state')).status, 200)
  assert.equal(
    (await call('change', { action: 'reviewed' }, { origin: 'https://untrusted.example' })).status,
    403,
  )
  assert.equal((await fetch(base + '/data/ideabook.sqlite')).status, 404)
  await call('logout', {})
  assert.equal((await call('state')).status, 401)
})

test('invalid AI results fail without saving, failures hide upstream content, specified folder wins', async () => {
  const options = { key: 'test', model: 'deepseek-flash', folders: [], signal: new AbortController().signal }
  const input = { source: '办读书会', target: '指定目录' }
  await assert.rejects(
    organize(input, options, async () => Response.json({ choices: [] })),
    /格式/,
  )
  await assert.rejects(
    organize(input, options, async () => new Response('secret', { status: 401 })),
    /密钥无效/,
  )
  assert.equal((await organize(input, options, mockProvider)).folder, input.target)
})

test('two devices can share a password-protected workspace behind an HTTPS proxy', async (t) => {
  const password = 'test-notebook-long-password'
  const origin = 'https://notes.example.com'
  const { close, base } = await serve(43004, { APP_ORIGIN: origin, APP_PASSWORD: password })
  t.after(close)
  // Model the plain HTTP hop from the reverse proxy to the private Node port.
  function throughProxy(path, body, cookie = '') {
    return new Promise((resolve, reject) => {
      const req = request(
        base + '/api/' + path,
        {
          method: body ? 'POST' : 'GET',
          headers: { host: 'notes.example.com', origin, cookie, 'content-type': 'application/json' },
        },
        (res) => {
          let json = ''
          res.setEncoding('utf8')
          res.on('data', (text) => {
            json += text
          })
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              cookie: res.headers['set-cookie']?.[0],
              value: JSON.parse(json),
            }),
          )
        },
      )
      req.on('error', reject)
      req.end(body ? JSON.stringify(body) : undefined)
    })
  }
  assert.equal((await throughProxy('state')).status, 401)
  const first = await throughProxy('login', { password })
  const second = await throughProxy('login', { password })
  assert.match(first.cookie, /HttpOnly;.*Secure/)
  assert.notEqual(first.cookie, second.cookie)
  const note = { action: 'confirm', title: '共同笔记', content: '跨设备同步测试', folder: '同步目录' }
  assert.equal((await throughProxy('change', note, first.cookie.split(';')[0])).status, 200)
  const state = await throughProxy('state', undefined, second.cookie.split(';')[0])
  assert.equal(state.value.settings.remote, true)
  assert.equal(state.value.notes[0].content, note.content)
})

test('media, duplicate data, snapshots, merge and restore', async (t) => {
  const { base, call, close } = await serve(43006)
  t.after(close)
  const data =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAwAB/atMa1kAAAAASUVORK5CYII='
  const asset = { key: 'img1', name: '图', data }
  const note = {
    action: 'confirm',
    ...proposal,
    extra: { review: 14, assets: [asset], links: [{ url: 'https://example.org', title: '资料' }] },
  }
  const a = (await call('change', note)).value
  const b = (await call('change', { ...note, title: '关联内容' })).value
  const saved = a.notes[0].extra.assets[0]
  assert.ok(saved.hash && !saved.data)
  assert.equal(saved.hash, b.notes[0].extra.assets[0].hash)
  const image = await fetch(base + '/api/asset/' + saved.hash)
  assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), data.split(',')[1])
  const merge = { ...note, id: a.id, version: 1, merge: { id: b.id, version: 1 } }
  assert.equal((await call('change', { ...merge, merge: { id: b.id, version: 2 } })).status, 409)
  const merged = (await call('change', merge)).value
  assert.ok(merged.notes.find((n) => n.id === b.id).deleted)
  assert.ok(
    !(await call('change', { action: 'restore', id: b.id, version: 2 })).value.notes.some((n) => n.deleted),
  )
  const restored = (await call('change', { action: 'renew', id: b.id, version: 3 })).value
  assert.ok(restored.notes.find((n) => n.id === b.id).extra.checked)
  assert.equal((await call('change', { ...note, folder: 'a/b/c' })).status, 400)
  const backup = await fetch(base + '/api/backup')
  assert.equal(
    Buffer.from(await backup.arrayBuffer())
      .subarray(0, 15)
      .toString(),
    'SQLite format 3',
  )
})

test('independent organization needs explicit consent before using any library context', async (t) => {
  const inputs = []
  const app = await serve(43113, { DEEPSEEK_API_KEY: 'sk-test-ideabook' }, (url, opts) => {
    inputs.push(JSON.parse(JSON.parse(opts.body).messages[1].content))
    return mockProvider(url, opts)
  })
  t.after(app.close)
  const first = (await app.call('change', { action: 'confirm', ...proposal })).value
  await app.call('change', { action: 'confirm', ...proposal, title: 'secret-other', content: 'never-share' })
  const data = { source: '今天的新记录', related: [first.id] }
  for (const includeLibrary of [undefined, false, 'true', true]) {
    const res = await app.call('organize', { ...data, includeLibrary })
    assert.equal(res.status, 200)
    const sent = inputs.at(-1)
    if (includeLibrary === true) {
      assert.deepEqual(sent.已有目录, [proposal.folder])
      assert.equal(sent.参考旧笔记[0].title, proposal.title)
      assert.equal(sent.参考旧笔记.length, 1)
    } else {
      assert.deepEqual(sent.已有目录, [])
      assert.deepEqual(sent.参考旧笔记, [])
      assert.equal(sent.用户偏好, '')
    }
    assert.doesNotMatch(JSON.stringify(sent), /secret-other|never-share/)
  }
  assert.equal((await app.call('state')).value.notes.length, 2)
})

test('research, articles, questions and image input use the approved context', async (t) => {
  const { call, close } = await serve(43007, { DEEPSEEK_API_KEY: 'sk-test-ideabook' }, (url, opts) => {
    if (url.endsWith('completions')) {
      const msg = JSON.parse(opts.body).messages[1].content
      if (Array.isArray(msg)) {
        assert.equal(msg[2].type, 'image_url')
        assert.equal(JSON.parse(msg[0].text).参考旧笔记[0].title, proposal.title)
      }
    }
    return mockProvider(url, opts)
  })
  t.after(close)
  const first = (await call('change', { action: 'confirm', ...proposal })).value
  assert.equal((await call('article', { url: 'https://example.org/' })).value.title, '读书会动态')
  assert.equal((await call('article', { url: 'file:///test' })).status, 400)
  const result = await call('organize', {
    source: '周五',
    mode: 'research',
    query: '图书馆',
    includeLibrary: true,
    related: [first.id],
    images: [{ key: 'img', data: 'data:image/jpeg;base64,AA==' }],
  })
  assert.equal(result.value.links[0].url, 'https://example.org/')
  assert.equal((await call('answer', { question: '时间', ids: [first.id] })).value.answer, '周五举行 [1]')
  assert.equal((await call('state')).value.notes.length, 1)
})

test('legacy migration removes only untouched examples and keeps user data and edits', async (t) => {
  mkdirSync('test-results', { recursive: true })
  const file = resolve('test-results', randomUUID() + '.sqlite')
  const db = new DatabaseSync(file)
  t.after(() => unlinkSync(file))
  db.exec(`CREATE TABLE folders(id TEXT PRIMARY KEY,name TEXT UNIQUE,color INTEGER);
    CREATE TABLE notes(id TEXT PRIMARY KEY,title TEXT,folder TEXT,content TEXT,updated INTEGER,starred INTEGER DEFAULT 0,deleted INTEGER DEFAULT 0,version INTEGER DEFAULT 1,example INTEGER DEFAULT 0);
    INSERT INTO folders VALUES('01','工作项目',0),('02','学习笔记',1),('03','自定义',2);
    INSERT INTO notes (id,title,folder,content,updated,version,example) VALUES
    ('a','示例','01','示例',0,1,1),('b','原文','02','保留内容',42,1,0),('c','修改版','03','保留修改',77,2,1)`)
  db.close()
  for (let i = 0; i < 2; i++) {
    const notebook = openNotebook(file)
    const { notes, folders } = notebook.snapshot()
    assert.deepEqual(
      notes.map((n) => n.content),
      ['保留修改', '保留内容'],
    )
    assert.equal(folders.length, 2)
    assert.equal(notes[0].extra.assets.length, 0)
    notebook.close()
  }
})

test('explicit backup uploads a sqlite snapshot to WebDAV without exposing credentials', async (t) => {
  let calls = 0
  const app = await serve(
    43008,
    { NUTSTORE_EMAIL: 'demo@example.org', NUTSTORE_PASSWORD: 'demo-password' },
    async (url, opts) => {
      calls++
      assert.match(url, /^https:\/\/dav\.jianguoyun\.com\/dav\/IdeaBook-[0-6]\.sqlite$/)
      assert.equal(opts.method, 'PUT')
      assert.equal(opts.body.subarray(0, 15).toString(), 'SQLite format 3')
      return new Response(null, { status: 201 })
    },
  )
  t.after(app.close)
  const snapshot = (await app.call('state')).value
  assert.equal(snapshot.prefs.backup, false)
  assert.equal(calls, 0)
  assert.ok(!JSON.stringify(snapshot).includes('demo-password'))
  assert.ok((await app.call('upload', {})).value.prefs.backupAt > 0)
  assert.equal(calls, 1)
})
test('local reminders survive missed sessions and respect snoozes, custom review cycles and opt-out', () => {
  const p = {
    enabled: true,
    since: +new Date(2026, 10, 27, 11),
    time: '20:00',
    weekday: 0,
    monthly: true,
    day: 1,
    snooze: 0,
  }
  assert.equal(reminder(p, new Date(2026, 10, 29, 19, 59)), false)
  assert.equal(reminder(p, new Date(2026, 10, 29, 20)), true)
  const later = new Date(2026, 10, 30, 8)
  assert.equal(reminder(p, later), true)
  assert.equal(reminder({ ...p, snooze: +later + 1000 }, later), false)
  assert.equal(reminder({ ...p, since: +later }, new Date(2026, 11, 1, 20)), true)
  assert.equal(reminder({ ...p, enabled: false }, later), false)
  assert.equal(due({ updated: Date.now() - 8 * 86400000, extra: { review: 7 } }), true)
  assert.equal(due({ updated: 0, extra: { review: 7, checked: Date.now() } }), false)
  assert.equal(due({ updated: 0, extra: { review: 0 } }), false)
})
test('matching compares note substance and excludes deleted notes', () => {
  const first = { id: 'a', title: '读书会', content: '## 结论与行动\n邀请嘉宾' }
  const second = { id: 'b', title: '餐厅', content: '## 结论与行动\n排队等候' }
  assert.deepEqual(
    similar('读书会\n## 结论与行动\n探讨书籍', [first, second, { ...first, id: 'c', deleted: 1 }]),
    [first],
  )
})
