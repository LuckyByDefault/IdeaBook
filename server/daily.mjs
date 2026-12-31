import { Cron } from 'croner'
import { chat, guard } from './deepseek.mjs'
import { field, reject } from './storage.mjs'
import { compareIdea, keywords, engines } from './research.mjs'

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
const discovery = `
生活、健康习惯、学习和工作的新做法都可以，不强求编程。优先想出新的核心做法，其次才是在现有做法上有实质帮助的改进。
与此前的候选换个角度，不能仅改写措辞。额外返回 query 和 githubQuery 两个字段。query 是用于公开网络查重的 2 至 6 个通用检索词，包含核心做法、应用场景和预期目标，githubQuery 是查找相关开源项目用的 2 至 3 个英文关键词。用空格分词。
只用普通主题词和空格，不得包含原文、私密细节、人名、单位、地名、项目名称、账号、网址、数字、个人标识或操作符。`

function safeTerms(raw, material) {
  const terms = keywords(raw)
  const parts = terms.split(' ')
  if (
    parts.length < 2 ||
    parts.length > 6 ||
    parts.some((s) => !/^([a-zA-Z]{1,20}|[\p{Script=Han}]{1,8})$/u.test(s))
  )
    reject(422, '未能提炼安全的公开主题词，已停止搜索。')
  const key = normalized(terms)
  if (
    material.some(
      (n) =>
        normalized(n.标题) === key ||
        (key.length >= 8 && [n.标题, n.正文].some((x) => normalized(x).includes(key))),
    )
  )
    reject(422, '检索词与原文重合，已停止公开搜索。')
  return terms
}

function similar(a, b) {
  a = normalized(a)
  b = normalized(b)
  if (a === b) return true
  if (Math.min(a.length, b.length) < 8) return false
  const grams = (s) => new Set(Array.from({ length: s.length - 2 }, (_, i) => s.slice(i, i + 3)))
  const x = grams(a),
    y = grams(b)
  return (2 * [...x].filter((g) => y.has(g)).length) / (x.size + y.size) >= 0.8
}

function candidate(result, selection, repo, engine, model) {
  const count = selection.length + Number(!!repo)
  if (
    !Array.isArray(result?.sources) ||
    !result.sources.length ||
    result.sources.some((n) => !Number.isInteger(n) || n < 1 || n > count)
  )
    reject(502, '灵感来源无效，请重试。')
  const refs = [...new Set(result.sources)]
  const sources = refs
    .filter((n) => n <= selection.length)
    .map((index) => {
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
  if (repo && refs.includes(count)) idea.project = { title: repo.name, url: repo.url, index: count }
  for (const [, num] of idea.rationale.matchAll(/\[(\d+)\]/g))
    if (!refs.includes(Number(num))) reject(502, '灵感引用无法核对，请重试。')
  return idea
}

async function propose({
  generate,
  judge,
  day,
  now,
  material,
  selection,
  repo,
  config,
  model,
  history,
  prior,
  signal,
  search,
  github,
  progress,
}) {
  const previous = []
  let lastError
  let improvement
  const offset = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000)
  const attempts = config.web ? 3 : 1
  for (let i = 0; i < attempts; i++) {
    signal.throwIfAborted()
    try {
      if (config.web) progress(`正在构思第 ${i + 1} 个方案…`)
      const result = await chat({ generate }, instruction + (config.web ? discovery : ''), {
        日期: day,
        角度: lenses[(offset + i) % lenses.length],
        材料: material,
        ...(config.web ? { 避免重复: previous } : {}),
      })
      signal.throwIfAborted()
      const idea = candidate(result, selection, repo, config.engine, model)
      const duplicate = [...history, ...previous].some(
        (x) => normalized(x.title) === normalized(idea.title) || similar(x.idea, idea.idea),
      )
      if (duplicate && !config.web) reject(409, '和最近的灵感重复，本次未推送。可以换一组笔记再试。')
      if (!config.web) return idea
      previous.push({ title: idea.title, idea: idea.idea })
      if (duplicate) continue
      const query = safeTerms(result.query, material)
      const ghQuery = config.learn ? safeTerms(result.githubQuery, material) : ''
      progress('正在检索公开网页，核对是否已有相同做法…')
      const evidence = await search(config.web, query)
      signal.throwIfAborted()
      let partial = false,
        unavailable = false
      if (config.learn) {
        progress('正在查找可借鉴的公开项目和代码…')
        const matches = await github.search(ghQuery, signal).catch((e) => {
          if (e.status !== 502) throw e
          unavailable = true
          return { partial: false, repos: [], code: [] }
        })
        partial = matches.partial
        for (const ref of [...matches.repos, ...matches.code])
          if (ref.summary)
            evidence.push({ kind: 'github', title: ref.name, url: ref.url, summary: ref.summary })
      }
      signal.throwIfAborted()
      progress('正在比较已有做法和实际改进…')
      const review = await compareIdea({ idea, evidence, generate: judge.generate, history: prior })
      signal.throwIfAborted()
      if (!review) continue
      idea.review = {
        ...review,
        query,
        ghQuery,
        partial,
        unavailable,
        service: config.web,
        judge: config.judge || config.engine,
        judgeModel: judge.model,
        attempt: i + 1,
      }
      if (review.verdict === 'distinct') return idea
      improvement ??= idea
    } catch (e) {
      signal.throwIfAborted()
      if (!config.web || !e.status) throw e
      if (e.status !== 422 && !(e.status === 400 && e.message.includes('检索词'))) {
        if (improvement && e.status === 502) return improvement
        throw e
      }
      lastError = e
    }
  }
  if (improvement) return improvement
  if (lastError) throw lastError
  reject(409, '本轮候选与已有做法相同或缺少实质差异，本次不推送。可以更换材料后重试。')
}

export function dailyService({
  db,
  notify,
  sessionFor,
  context,
  research,
  github,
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
    waiting = false,
    stage = ''
  const status = () => ({
    ...config,
    today: dateKey(clock()),
    delivered: store.has(dateKey(clock())),
    running: !!controller,
    stage,
    error: failure,
    waiting,
  })
  function configure(data) {
    if (
      typeof data.enabled !== 'boolean' ||
      typeof data.time !== 'string' ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.time) ||
      !engines.includes(data.engine)
    )
      reject(400, '请检查时间与模型。')
    const folder = field(data.folder, 64, '范围', true)
    const web = data.web ?? ''
    const judge = web ? (data.judge ?? '') : ''
    if (![web, judge].every((value) => value === '' || engines.includes(value)))
      reject(400, '请选择查重和对比服务。')
    const project = field(data.project ?? '', 150, '仓库名称', true)
    if (project && !/^(?:[\w-]+\/[\w.-]+|public:[a-zA-Z0-9-]{1,39})$/.test(project))
      reject(400, '请从列表中选择公开仓库。')
    if (folder && !db.snapshot().folders.some((f) => f.id === folder)) reject(400, '所选目录已不存在。')
    const next = {
      enabled: data.enabled,
      time: data.time,
      engine: data.engine,
      folder,
      web,
      judge,
      project,
      learn: !!web && data.learn === true,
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
    const needsGPT = [config.engine, config.web, config.web && config.judge].includes('chatgpt')
    const owner = manual || sessionFor(needsGPT ? 'chatgpt' : config.engine)
    if (!owner || owner.pending) return
    if (needsGPT && !owner.gpt?.models?.length) {
      if (!waiting) {
        waiting = true
        failure = '请在「设置 → 模型」连接 ChatGPT，连接后可继续生成。'
        notify()
      }
      return
    }
    const history = store.history()
    const selection = pick(db, config.folder, history)
    const prior = config.web
      ? history
          .filter(
            (item) =>
              (!item.project || item.project.title === config.project) &&
              item.sources.every((ref) => {
                const note = db.find(ref.id)
                return note && !note.deleted && (!config.folder || note.folder === config.folder)
              }),
          )
          .slice(0, 8)
      : []
    if (!selection.length && !config.project) {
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
      const settings = config
      const creator = await context(owner, engine, signal)
      const { model, generate } = creator
      const judge =
        settings.web && settings.judge && settings.judge !== engine
          ? await context(owner, settings.judge, signal)
          : creator
      signal.throwIfAborted()
      let repo = null
      if (settings.project?.startsWith('public:')) {
        const { login, repos } = await github.mine(signal)
        if ('public:' + login !== settings.project) reject(403, 'GitHub 登录账号已改变，请重新选择仓库。')
        const pool = repos.filter((r) => r.private === false).sort((a, b) => a.name.localeCompare(b.name))
        const start = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000)
        for (let i = 0; i < pool.length; i++) {
          try {
            repo = await github.read(pool[(start + i) % pool.length].name, signal, true)
            break
          } catch (e) {
            if (e.status !== 422) throw e
          }
        }
        if (!repo) reject(422, '没有可用的公开 README，请更换取材范围。')
      } else if (settings.project) repo = await github.read(settings.project, signal, true)
      if (repo && selection.length === 3) selection.pop()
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

      if (repo) material.push({ 编号: selection.length + 1, 标题: repo.name, 正文: repo.text.slice(0, 1800) })
      const idea = await propose({
        generate,
        judge,
        day,
        now,
        material,
        selection,
        repo,
        config: settings,
        model,
        history,
        prior,
        signal,
        github,
        search: settings.web
          ? research(owner, engine === 'codex' ? model : undefined, signal, settings.web)
          : undefined,
        progress(value) {
          stage = value
          notify()
        },
      })
      signal.throwIfAborted()
      if (day !== dateKey(clock())) reject(409, '日期已变化，请重新生成。')
      if (store.put(day, idea)) onReady?.(day)
    } catch (e) {
      if (!signal.aborted) failure = e.status ? e.message : '生成失败，请检查模型连接后重试。'
    } finally {
      controller = undefined
      stage = ''
      if (!stopped) notify()
    }
  }
  const check = () => run().catch(() => {})
  const timer = schedule ? new Cron('* * * * *', { protect: true, unref: true }, check) : null
  return {
    status,
    configure,
    cancel: () => controller?.abort(),
    run,
    check,
    close: () => {
      stopped = true
      timer?.stop()
      controller?.abort()
    },
  }
}
