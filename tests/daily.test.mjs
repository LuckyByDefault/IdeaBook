import test from 'node:test'
import assert from 'node:assert/strict'
import { dailyService, due } from '../server/daily.mjs'
import { openNotebook } from '../server/storage.mjs'
import { serve } from './fixture.mjs'

const sample = {
  title: '试行两轮投票',
  idea: '两轮匿名投票有助于减少顺序偏差',
  rationale: '意见变化 [1]',
  experiment: '比较两次排序。',
  risk: '样本太少。',
  sources: [1],
}
const config = { enabled: true, engine: 'codex', time: '20:00', folder: '', since: '2026-12-29' }
const today = new Date(2026, 11, 30, 20)
test('20:00 local time, missed evening advances the next delivery, no duplicates or backlog', () => {
  const has = (day) => day === '2026-12-29'
  assert.equal(due(config, new Date(2026, 11, 30, 19, 59), has), false)
  assert.equal(due(config, today, has), true)
  assert.equal(
    due(config, today, () => true),
    false,
  )
  assert.equal(
    due(config, new Date(2026, 11, 30, 9), () => false),
    true,
  )
  assert.equal(due({ ...config, enabled: false }, today, has), false)
  assert.equal(
    due({ ...config, since: '2026-12-30' }, new Date(2026, 11, 30, 9), () => false),
    false,
  )
})
function setup(t, generate) {
  const db = openNotebook(':memory:')
  t.after(() => db.close())
  const seed = (title, folder = '工作') =>
    db.mutate('confirm', {
      title,
      content: title + 'x'.repeat(2000),
      folder,
      extra: { record: 'hidden-record' },
    })
  const args = {
    db,
    clock: () => today,
    sessionFor: () => ({}),
    notify: () => {},
    schedule: false,
    context: async () => ({ model: 'gpt-test', generate }),
  }
  const daily = dailyService(args)
  t.after(daily.close)
  daily.configure(config)
  return { db, seed, args, daily }
}
test('one delivery across concurrent windows and restarts, scope limited to active text only', async (t) => {
  let calls = 0,
    sent
  const { seed, db, daily, args } = setup(t, async (_, info) => {
    calls++
    sent = info
    return JSON.stringify(sample)
  })
  const first = seed('A')
  for (const title of ['B', 'C', 'D', 'E']) seed(title)
  seed('other-folder', 'private')
  db.mutate('trash', { id: seed('trash-note'), version: 1 })
  daily.configure({ ...config, folder: db.find(first).folder })
  await Promise.all([daily.run(), daily.run(), daily.run({})])
  assert.equal(calls, 1)
  assert.equal(sent.材料.length, 3)
  assert.ok(sent.材料.every((n) => n.正文.length <= 1800))
  assert.doesNotMatch(JSON.stringify(sent), /other-folder|hidden-record|trash-note/)
  assert.equal(db.snapshot().notes.length, 7)
  const second = dailyService(args)
  await second.run()
  assert.equal(calls, 1)
  const item = db.daily.history()[0]
  assert.equal(item.day, '2026-12-30')
  assert.equal(item.seen, false)
  db.daily.read(item.day)
  assert.equal(db.daily.history()[0].seen, true)
  db.mutate('trash', { id: item.sources[0].id, version: 1 })
  assert.equal(db.daily.history().length, 0)
  await second.run()
  assert.equal(calls, 1)
  second.close()
})
test('no notes, missing ChatGPT login, bad citations and duplicate ideas never pollute notes', async (t) => {
  let result = { ...sample, sources: [99] }
  const { seed, db, daily, args } = setup(t, async () => JSON.stringify(result))
  await daily.run()
  assert.match(daily.status().error, /没有/)
  seed('正文')
  daily.configure({ ...config, engine: 'chatgpt' })
  await daily.run()
  assert.ok(daily.status().waiting)
  daily.configure(config)
  await daily.run()
  assert.match(daily.status().error, /来源/)
  assert.equal(db.daily.history().length, 0)
  result = sample
  await daily.run({})
  const next = dailyService({ ...args, clock: () => new Date(2026, 11, 31, 20) })
  await next.run()
  assert.match(next.status().error, /重复/)
  assert.equal(db.daily.history().length, 1)
  assert.equal(db.snapshot().notes.length, 1)
  next.close()
})
test('cancelling automatic delivery or changing a source during inference discards result', async (t) => {
  let finish
  const { seed, db, daily } = setup(
    t,
    () =>
      new Promise((resolve) => {
        finish = () => resolve(JSON.stringify(sample))
      }),
  )
  const id = seed('original')
  const running = daily.run()
  await Promise.resolve()
  daily.configure({ ...config, enabled: false })
  finish()
  await running
  assert.equal(db.daily.history().length, 0)
  const changed = daily.run({})
  await Promise.resolve()
  db.mutate('star', { id, version: 1 })
  finish()
  await changed
  assert.equal(db.daily.history().length, 0)
})
test('manual request uses account catalog model and never sends to a fallback provider', async (t) => {
  const app = await serve(
    43172,
    {},
    () => {
      throw Error('wrong provider')
    },
    {
      codex: 'test',
      codexModel: async () => 'gpt-visible',
      execute(_bin, args, options, done) {
        assert.ok(args.includes('--model') && args.includes('gpt-visible'))
        return {
          stdin: {
            on() {},
            end() {
              done(null, JSON.stringify(sample))
            },
          },
        }
      },
    },
  )
  t.after(app.close)
  assert.equal((await app.call('state')).value.settings.daily.enabled, false)
  await app.call('change', { action: 'confirm', title: '记录', folder: '活动', content: '准备投票' })
  const r = await app.call('daily', { action: 'generate' })
  assert.equal(r.value.ideas[0].model, 'gpt-visible')
  assert.equal(r.value.notes.length, 1)
  assert.equal((await app.call('daily', { action: 'configure', ...config, time: '24:00' })).status, 400)
  assert.equal((await app.call('daily', { action: 'configure', ...config, engine: 'deepseek' })).status, 400)
})
