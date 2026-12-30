import { Cron } from 'croner'
import { chat, guard } from './deepseek.mjs'
import { field, reject } from './storage.mjs'

const lenses = [
  '把另一个领域的做法移植到当前问题，指出迁移条件',
  '反过来检验一个被默认接受的前提',
  '从尚未解决的阻力设计一个低成本原型',
  '寻找两种做法之间的矛盾，提出能区分它们的实验',
  '把一次性的经验变成能重复验证的流程',
  '换一个使用者或场景，寻找之前忽略的需求',
  '尝试用很少的时间或资源验证关键假设，不假定原有预算或时长',
]
const pad = (n) => String(n).padStart(2, '0')
export const dateKey = (d) => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
const minutes = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes())

// The most recent missed evening can advance today's delivery to the next launch.
// Never replay a backlog and never send a second push that evening.
export function due(settings, now, has) {
  const today = dateKey(now)
  if (!settings.enabled || has(today)) return false
  if (minutes(now) >= settings.time) return true
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  return settings.since < today && !has(dateKey(yesterday))
}

function pick(db, folder, history) {
  const notes = db.daily.candidates(folder)
  const used = new Map()
  for (const [i, item] of history.entries())
    for (const ref of item.sources)
      if (!used.has(ref.id)) used.set(ref.id, { ago: i + 1, version: ref.version })
  const weight = (n) => {
    const last = used.get(n.id)
    return (last && last.version === n.version ? last.ago : 32) + (n.starred ? 1 : 0)
  }
  notes.sort((a, b) => weight(b) - weight(a))
  const selected = []
  while (selected.length < 3 && notes.length) {
    const distinct = notes.findIndex(
      (n) => !selected.some((x) => x.folder === n.folder) && weight(n) >= weight(notes[0]) - 3,
    )
    selected.push(notes.splice(Math.max(0, distinct), 1)[0])
  }
  return selected
}

const instruction = `你是帮助用户做小实验的研究伙伴。${guard}
用简体中文给出且只给出一条可以验证的新设想。先确定用户要解决的具体问题，再思考材料之间的联系。
原有数据、耗时和预算只能引用材料中的明确信息。自己提出的数字必须说明是实验建议，不能写成已知情况。
不要复述摘要或泛谈效率。明确已有事实与新假设的界线，用材料的具体细节解释推导，指出可能失败的条件。
只用实际相关的来源，按输入编号在 rationale 中标注 [1] 等。只有一篇时从单篇延伸，不虚构第二篇。
设计一个 30 分钟内能启动、带观察指标和判断条件的实验。只输出纯 JSON，对象字段为
{"title":"简短具体的题目","idea":"用一两句话描述设想","rationale":"来自哪些线索，为什么可能成立","experiment":"下一步操作与判断标准","risk":"反例或失效条件","sources":[1]}`
const normalized = (t) => t.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')

export function dailyService({
  db,
  notify,
  sessionFor,
  context,
  initial = false,
  clock = () => new Date(),
  onReady,
  schedule = true,
}) {
  const store = db.daily
  let config = store.settings() ?? {
    enabled: initial,
    time: '20:00',
    engine: 'codex',
    folder: '',
    since: dateKey(clock()),
  }
  if (!store.settings() && initial) store.configure(config)
  let controller,
    failure = '',
    attempted = '',
    stopped = false,
    waiting = false
  const status = () => ({
    ...config,
    today: dateKey(clock()),
    delivered: store.has(dateKey(clock())),
    running: !!controller,
    error: failure,
    waiting,
  })
  function configure(data) {
    if (
      typeof data.enabled !== 'boolean' ||
      typeof data.time !== 'string' ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.time) ||
      !['chatgpt', 'codex'].includes(data.engine)
    )
      reject(400, '请检查时间与模型。')
    const folder = field(data.folder, 64, '范围', true)
    if (folder && !db.snapshot().folders.some((f) => f.id === folder)) reject(400, '所选目录已不存在。')
    const next = {
      enabled: data.enabled,
      time: data.time,
      engine: data.engine,
      folder,
      since: dateKey(clock()),
    }
    store.configure(next)
    controller?.abort()
    config = next
    failure = attempted = ''
    waiting = false
    notify()
  }
  async function run(manual) {
    if (stopped || controller) return
    const now = clock(),
      day = dateKey(now)
    if (store.has(day)) return
    if (!manual && (!due(config, now, store.has) || attempted === day)) return
    const owner = manual || sessionFor(config.engine)
    if (!owner || owner.pending) return
    if (config.engine === 'chatgpt' && !owner.gpt?.models?.length) {
      if (!waiting) {
        waiting = true
        failure = '请在「设置 → 模型」连接 ChatGPT，连接后可继续生成。'
        notify()
      }
      return
    }
    const history = store.history()
    const selection = pick(db, config.folder, history)
    if (!selection.length) {
      const msg = '所选范围还没有带正文的笔记。保存笔记后再试。'
      if (msg !== failure) {
        failure = msg
        notify()
      }
      return
    }
    const task = new AbortController()
    const { signal } = task
    controller = task
    const engine = config.engine
    attempted = day
    failure = ''
    waiting = false
    notify()
    try {
      const { model, generate } = await context(owner, engine, signal)
      signal.throwIfAborted()
      const material = selection.map((n, i) => {
        const current = db.find(n.id)
        if (!current || current.deleted || current.version !== n.version)
          reject(409, '资料有变化，请重新生成。')
        return {
          编号: i + 1,
          标题: n.title,
          正文: current.content.replace(/!\[[^\]]*\]\(media-[\w-]+\)/g, '').slice(0, 1800),
        }
      })
      const result = await chat({ generate }, instruction, {
        日期: day,
        角度: lenses[
          Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000) % lenses.length
        ],
        材料: material,
      })
      signal.throwIfAborted()
      if (day !== dateKey(clock())) reject(409, '日期已变化，请重新生成。')
      if (
        !Array.isArray(result?.sources) ||
        !result.sources.length ||
        result.sources.some((n) => !Number.isInteger(n) || n < 1 || n > selection.length)
      )
        reject(502, '灵感来源无效，请重试。')
      const sources = [...new Set(result.sources)].map((index) => {
        const { id, version, title } = selection[index - 1]
        return { id, version, title, index }
      })
      const idea = {
        engine,
        model,
        sources,
        title: field(result.title, 120, '灵感标题'),
        idea: field(result.idea, 1000, '新思路'),
        rationale: field(result.rationale, 1400, '依据'),
        experiment: field(result.experiment, 1000, '实验'),
        risk: field(result.risk, 600, '风险'),
      }
      for (const [, num] of idea.rationale.matchAll(/\[(\d+)\]/g))
        if (!sources.some((s) => s.index === Number(num))) reject(502, '灵感引用无法核对，请重试。')
      if (
        history.some(
          (x) => normalized(x.title) === normalized(idea.title) || normalized(x.idea) === normalized(idea.idea),
        )
      )
        reject(409, '和最近的灵感重复，本次未推送。可以换一组笔记再试。')
      if (store.put(day, idea)) onReady?.(day)
    } catch (e) {
      if (!signal.aborted) failure = e.status ? e.message : '生成失败，请检查模型连接后重试。'
    } finally {
      controller = undefined
      if (!stopped) notify()
    }
  }
  const check = () => run().catch(() => {})
  const timer = schedule ? new Cron('* * * * *', { protect: true, unref: true }, check) : null
  return {
    status,
    configure,
    run,
    check,
    close: () => {
      stopped = true
      timer?.stop()
      controller?.abort()
    },
  }
}
