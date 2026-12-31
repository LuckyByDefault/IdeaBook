export type Folder = { id: string; name: string; color: number }
export type Asset = { key: string; name: string; mime: string; hash?: string; data?: string }
export type Link = { url: string; title: string }
export type Extra = {
  assets: Asset[]
  links: Link[]
  related: string[]
  review: number
  checked?: number
  record?: string
}
export type Note = {
  id: string
  title: string
  folder: string
  content: string
  version: number
  updated: number
  starred: number
  deleted: number
  extra: Extra
  folderName?: string
}
export type Prefs = {
  rules: string
  memory: string
  enabled: boolean
  weekday: number
  monthly: boolean
  day: number
  time: string
  since: number
  snooze: number
  backup: boolean
  backupAt?: number
}
export type AgentRequest = { id: string; client: string; query: string; purpose: string; expires: number }
export const labels = {
  deepseek: 'DeepSeek',
  chatgpt: 'ChatGPT',
  codex: 'Codex',
  kimicode: 'Kimi Code',
  kimi: 'Kimi',
}
export type Engine = keyof typeof labels
export type Settings = {
  daily?: DailyConfig & {
    today: string
    delivered: boolean
    running: boolean
    stage?: string
    error: string
    waiting: boolean
  }
  local: boolean
  offline?: boolean
  catalog?: { count: number; files: number; updated?: number }
  agentEnabled?: boolean
  mcp?: { command: string; args: string[]; env?: { ELECTRON_RUN_AS_NODE: string } }
  requests?: AgentRequest[]
  chatgpt: { id: string; name: string }[]
  chatgptError?: string
  codex: boolean
  kimiCode?: boolean
  kimiConfigured?: boolean
  kimiSession?: boolean
  kimiCanSave?: boolean
  kimiSaved?: boolean
  kimiModel?: string
  savedKey: boolean
  canSave: boolean
  vaultError: boolean
  envKey: boolean
  model: string
  configured: boolean
  session: boolean
  locked: boolean
  remote: boolean
  canBackup: boolean
}
export type DailyConfig = {
  enabled: boolean
  time: string
  engine: Engine
  folder: string
  web?: '' | Engine
  judge?: '' | Engine
  learn?: boolean
  project?: string
}
export type DailyIdea = {
  day: string
  seen: boolean
  engine: DailyConfig['engine']
  model: string
  title: string
  idea: string
  rationale: string
  experiment: string
  risk: string
  sources: { id: string; version: number; title: string; index: number }[]
  project?: Link & { index: number }
  review?: {
    verdict: 'distinct' | 'improvement'
    difference: string
    benefit: string
    comparisons: (Link & { detail: string; kind: 'web' | 'github' })[]
    service: Engine
    judge?: Engine
    judgeModel?: string
    query: string
    ghQuery: string
    partial: boolean
    unavailable?: boolean
    attempt: number
  }
}
declare global {
  interface Window {
    ideaDesktop?: {
      version: string
      checkUpdates: () => Promise<void>
      draftState: (dirty: boolean) => void
      authorize: (url: string) => Promise<boolean>
      onDaily: (handler: () => void) => () => void
    }
  }
}
export type Library = {
  ideas?: DailyIdea[]
  notes: Note[]
  folders: Folder[]
  settings: Settings
  revision: string
  prefs: Prefs
  defaultRules: string
}
export type Proposal = {
  title: string
  folder: string
  content: string
  questions: string[]
  relation?: string
  review?: number
  links?: Link[]
}
export type Mode = 'faithful' | 'assist' | 'research'
export type Draft = {
  title: string
  folder: string
  content: string
  extra: Extra
  original?: Note
  merge?: Note
  integrating?: boolean
  questions: string[]
  source: string
  feedback: string
  relation: string
  method?: 'local' | 'ai'
  engineName?: string
  mode: Mode
}
export type Panel =
  | 'daily'
  | 'settings'
  | 'rules'
  | 'review'
  | 'ask'
  | 'trash'
  | 'backup'
  | 'history'
  | 'share'
  | 'folder'
  | 'connect'
  | 'link'
  | 'media'
  | 'ai'
export const fresh = (n?: Note, folder = ''): Draft => ({
  original: n,
  title: n?.title ?? '',
  folder,
  content: n?.content ?? '',
  extra: n?.extra ?? { assets: [], links: [], related: [], review: 0 },
  questions: [],
  source: '',
  feedback: '',
  relation: '',
  mode: 'assist',
})
export const modes = { faithful: '忠实整理', assist: '思维辅助', research: '研究助手' }
export const reminder = (p: Prefs, now = new Date()) => {
  if (!p.enabled || p.snooze > +now) return false
  const [h, m] = p.time.split(':').map(Number)
  const weekly = new Date(now)
  weekly.setHours(h, m, 0, 0)
  weekly.setDate(now.getDate() - ((now.getDay() + 7 - p.weekday) % 7))
  if (weekly > now) weekly.setDate(weekly.getDate() - 7)
  const monthly = new Date(now.getFullYear(), now.getMonth(), p.day, h, m)
  if (monthly > now) monthly.setMonth(monthly.getMonth() - 1)
  return +weekly > p.since || (p.monthly && +monthly > p.since)
}
export const due = (n: Note) =>
  n.extra.review > 0 && (n.extra.checked || n.updated) + 86400000 * n.extra.review < Date.now()
export const formatDate = (stamp: number) =>
  new Date(stamp).toLocaleString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export const folderOf = (n: Note, db: Library) =>
  n.folderName ?? db.folders.find((f) => f.id === n.folder)?.name ?? ''
export const assetUrl = (a: Asset) => a.data || '/api/asset/' + a.hash
export const picture = (a: Asset) => '![' + a.name.replace(/[\[\]\n]/g, '') + '](media-' + a.key + ')'
export const withImages = (content: string, assets: Asset[]) =>
  [
    content,
    ...assets
      .filter((a) => a.mime.startsWith('image/') && !content.includes('(media-' + a.key + ')'))
      .map(picture),
  ]
    .filter(Boolean)
    .join('\n\n')
export const titleFor = (d: Draft) =>
  d.title.trim() ||
  shortTitle(d.content.replace(/!\[.*?\]\(media-.*?\)/g, '')) ||
  d.extra.links[0]?.title?.slice(0, 80) ||
  d.extra.assets[0]?.name.slice(0, 80) ||
  '未命名笔记'
export const hasData = (d: Draft) => !!(d.content.trim() || d.extra.assets.length || d.extra.links.length)
export const inLibrary = (db: Library) => db.notes.filter((n) => !n.deleted)
export const linkUnion = (...sets: Link[][]) => Array.from(new Map(sets.flat().map((x) => [x.url, x])).values())
export const message = (e: unknown) => (e instanceof Error ? e.message : '操作失败，请重试。')
export const dayOptions = [0, 7, 14, 30, 90, 180, 365]
export class ApiError extends Error {
  status: number
  stage?: string
  constructor(message: string, status: number, stage?: string) {
    super(message)
    this.status = status
    this.stage = stage
  }
}

export async function api<T>(path: string, body?: object, signal?: AbortSignal, revision?: string): Promise<T> {
  let response
  try {
    response = await fetch('/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : revision ? { 'If-None-Match': revision } : {},
      body: body && JSON.stringify(body),
      signal,
    })
  } catch {
    throw new ApiError('暂时连不上笔记服务，请检查网络后重试。', 0)
  }
  const result = await response.json()
  if (!response.ok) throw new ApiError(result.error, response.status, result.stage)
  return result
}

export function shortTitle(source: string) {
  const first =
    source
      .replace(/^[\s#>*-]+/, '')
      .split(/[\n。！？!?；;，,]/)
      .find((s) => s.trim())
      ?.trim() || ''
  return [...first].slice(0, 24).join('')
}

function terms(text: string) {
  const words =
    text
      .toLowerCase()
      .replace(/!\[.*?\]\(media-.*?\)/g, '')
      .replace(/^#+\s*(背景与问题|核心观点|分析与思考|结论与行动|补充资料|补充信息)/gm, '')
      .match(/[a-z0-9]{2,}|[\u3400-\u9fff]+/g) ?? []
  const out = new Set<string>()
  for (const word of words) {
    if (/^[a-z0-9]/.test(word)) out.add(word)
    else for (let i = 0; i < word.length - 1; i++) out.add(word.slice(i, i + 2))
  }
  return out
}
const indexed = new WeakMap<Note, { title: Set<string>; all: Set<string> }>()
export function rank(query: string, notes: Note[], skip?: string) {
  const q = terms(query.slice(0, 6000))
  if (!q.size) return []
  return notes
    .filter((n) => !n.deleted && n.id !== skip)
    .map((n) => {
      let entry = indexed.get(n)
      if (!entry) {
        entry = { title: terms(n.title), all: terms(n.title + ' ' + n.content.slice(0, 6000)) }
        indexed.set(n, entry)
      }
      const { title, all } = entry
      let matches = 0,
        weight = 0
      for (const w of q)
        if (all.has(w)) {
          matches++
          weight += title.has(w) ? 3 : 1
        }
      const score = weight / Math.sqrt(q.size * (all.size + 1))
      return { note: n, score, matches }
    })
    .filter((r) => r.matches > 0)
    .sort((a, b) => b.score - a.score)
}
export function similar(text: string, notes: Note[], skip?: string) {
  return rank(text, notes, skip)
    .filter((r) => r.score >= 0.11 && (r.matches >= 2 || r.score >= 0.45))
    .slice(0, 4)
    .map((r) => r.note)
}
export function localProposal(d: Draft): Proposal {
  const content = d.content.trim()
  const plan = /需要|待办|计划|安排|联系|准备|下周|明天|提醒|完成|跟进/
  const news = /新闻|今日|快讯/
  const tech = /编程|接口|API|代码|开发|报错|技术|算法/i
  const folder =
    d.folder ||
    (/项目|会议|客户|需求/.test(content)
      ? '工作记录'
      : tech.test(content)
        ? '技术知识'
        : news.test(content)
          ? '资讯'
          : plan.test(content)
            ? '计划'
            : '随记')
  const review = /价格|版本|报价/.test(content)
    ? 30
    : news.test(content)
      ? 14
      : plan.test(content)
        ? 7
        : tech.test(content)
          ? 180
          : 0
  const lines = [
    ...new Set(
      content
        .split(/\n+|(?<=[。！？])/)
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ]
  const todos = lines.filter((l) => plan.test(l))
  const rest = lines.filter((l) => !plan.test(l))
  const clean = /^#{1,6} |^- |^\d+\. |^```|!\[|\|.*\|/m.test(content) || d.mode === 'faithful'
  const text = clean
    ? content
    : [
        rest.shift(),
        rest.length ? '## 核心观点\n\n' + rest.map((l) => '- ' + l).join('\n') : '',
        todos.length ? '## 结论与行动\n\n' + todos.map((l) => '- [ ] ' + l).join('\n') : '',
      ]
        .filter(Boolean)
        .join('\n\n')
  return {
    title: titleFor(d),
    folder,
    review,
    content: withImages(text, d.extra.assets),
    questions:
      d.mode === 'faithful'
        ? []
        : [todos.length ? '哪件事最优先，时间上有什么限制？' : '你最想保留的判断或下一步是什么？'],
  }
}
export function mergeInto(old: Note, d: Draft, db: Library): Draft {
  const a = old.extra,
    b = d.extra
  const assets = Array.from(new Map([...a.assets, ...b.assets].map((x) => [x.key, x])).values())
  const content = [old.content, '## 补充资料 · ' + titleFor(d), d.content].join('\n\n')
  return {
    ...fresh(old, folderOf(old, db)),
    merge: d.original,
    integrating: true,
    mode: d.mode,
    content,
    extra: {
      ...a,
      assets,
      links: linkUnion(a.links, b.links),
      related: [...new Set([...a.related, ...b.related])].filter(
        (id) => id !== old.id && id !== d.original?.id,
      ),
    },
  }
}
