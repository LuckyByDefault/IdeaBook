import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  CirclePlus,
  FileText,
  Film,
  Github,
  Folder,
  ImagePlus,
  Link2,
  Loader,
  Maximize2,
  Minimize2,
  Paperclip,
  PencilLine,
  Search,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react'
import { PaperPlane } from './Art'
import { Picker, useEngine, ready, EngineOptions } from './Models'
import { GitHubImport } from './GitHub'
import { Modal, ModalHeader, RenderNote } from './Controls'
import { accept, forAI, isMedia, readDocument, readMedia } from './imports'
import {
  api,
  ApiError,
  assetUrl,
  dayOptions,
  hasData,
  linkUnion,
  labels,
  type Engine,
  localProposal,
  mergeInto,
  message,
  modes,
  picture,
  similar,
  titleFor,
  withImages,
  type Asset,
  type Draft,
  type Library,
  type Link,
  type Mode,
  type Proposal,
} from './model'

const modeIcons = { faithful: BookOpen, assist: Brain, research: Search }
const modeText = {
  faithful: '保留原意与事实',
  assist: '梳理观点，发现遗漏并追问',
  research: '联网查证，附参考来源',
}
type Props = {
  db: Library
  draft: Draft
  setDraft: Dispatch<SetStateAction<Draft>>
  save: (d: Draft) => Promise<void>
  toast: (t: string) => void
  setup: (resume: (ai: boolean) => void) => void
  settings: () => void
  editing: boolean
  edit: (v: boolean) => void
  cancel: () => void
}
function plainUrl(text: string) {
  if (!/^https?:\/\/\S+$/i.test(text.trim())) return ''
  try {
    return new URL(text.trim()).href
  } catch {
    return ''
  }
}

export function Editor({ db, draft: d, setDraft, save, toast, setup, settings, editing, edit, cancel }: Props) {
  const [preview, view] = useState(!!d.merge)
  const [full, expand] = useState(false)
  const [menu, toggle] = useState(false)
  const [working, busy] = useState('')
  const [err, error] = useState('')
  const [previous, remember] = useState<Draft>()
  const [reply, answer] = useState('')
  const [dialog, show] = useState<'media' | 'link' | 'research' | 'ai' | 'github'>()
  const [url, link] = useState('')
  const [notes, excerpt] = useState('')
  const [query, search] = useState('')
  const [keep, retain] = useState(false)
  const [speech, speak] = useState(false)
  const [files, queue] = useState<File[]>([])
  const [compare, diff] = useState(false)
  const [dragging, drag] = useState(false)
  const [allowContext, consent] = useState(false)
  const [chosen, choose] = useState<string[]>([])
  const aiModel = useEngine(db.settings, d.method === 'ai' && reply.trim() ? 'revise' : 'write')
  const [onceSearch, setSearch] = useState<Engine | 'github'>()
  const [retry, setRetry] = useState<{ search: Engine | 'github'; vision: Engine | 'skip' }>()
  const [onceVision, setVision] = useState<Engine | 'skip'>()
  const [onceArticle, setArticle] = useState<Engine>()
  const searchEngine = onceSearch || aiModel.pick('search')
  const searchReady = searchEngine === 'github' ? db.settings.local : ready(db.settings, searchEngine)
  const articleEngine = onceArticle || aiModel.pick('article')
  const vision = onceVision || aiModel.overrides.vision || aiModel.base
  const hasPictures = d.extra.assets.some((a) => a.mime.startsWith('image/'))
  const omitImages = vision === 'skip'
  const route = {
    ...aiModel.params,
    vision: hasPictures ? vision : undefined,
    searchEngine: d.mode === 'research' ? searchEngine : undefined,
  }
  const articleAllowed = ['kimi', 'deepseek'].includes(articleEngine)
  const lastEngine = useRef('')
  const text = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const pending = useRef<AbortController>(undefined)
  const ModeIcon = modeIcons[d.mode]
  const findMatches = editing || dialog === 'research' || dialog === 'ai'
  const matches = useMemo(
    () =>
      findMatches
        ? similar(d.title + ' ' + d.content, db.notes, d.original?.id).filter((n) => n.id !== d.merge?.id)
        : [],
    [findMatches, d.title, d.content, db.notes, d.original, d.merge],
  )
  const stale = [d.original, d.merge].some(
    (n) => n && n.version !== db.notes.find((item) => item.id === n.id)?.version,
  )
  const relatedBlock = useRef<HTMLDivElement>(null)
  const dirty = hasData(d)
  const assetList = d.extra.assets
  const close = () => {
    setSearch(undefined)
    setVision(undefined)
    show(undefined)
    error('')
  }
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (d.original && d.mode === 'research') request()
  }, [])
  useEffect(() => {
    if (!menu) return
    function dismiss(e: MouseEvent) {
      if (!(e.target as Element).closest('.mode')) toggle(false)
    }
    window.addEventListener('click', dismiss)
    return () => window.removeEventListener('click', dismiss)
  }, [menu])
  function patch(p: Partial<Draft>) {
    setRetry(undefined)
    error('')
    setDraft((old) => ({ ...old, ...p }))
  }
  function extra(p: Partial<Draft['extra']>) {
    patch({ extra: { ...d.extra, ...p } })
  }
  async function run(label: string, fn: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return
    const c = new AbortController()
    pending.current = c
    setRetry(undefined)
    busy(label)
    error('')
    try {
      await fn(c.signal)
    } catch (e) {
      if (!c.signal.aborted) {
        error(message(e))
        if (e instanceof ApiError && e.stage === 'search') setRetry({ search: searchEngine, vision })
      }
    } finally {
      busy('')
      pending.current = undefined
    }
  }
  function add(content: string, assets: Asset[], links: Link[] = [], prior = d.content) {
    const body = [prior.trimEnd(), content.trim()].filter(Boolean).join('\n\n')
    if (body.length > 150000) throw Error('内容超过 15 万字符，请分段导入。')
    const list = [...assetList]
    for (const a of assets) if (!list.some((x) => x.data === a.data && x.data)) list.push(a)
    if (list.length > 80 || list.reduce((sum, x) => sum + (x.data?.length || 0), 0) > 125 * 1024 * 1024)
      throw Error('本次附件超出保存上限，请拆分到多篇笔记。')
    patch({ content: body, extra: { ...d.extra, assets: list, links: linkUnion(d.extra.links, links) } })
    view(false)
  }
  function openFile(kind?: keyof typeof accept) {
    if (!picker.current) return
    picker.current.accept = kind ? accept[kind] : Object.values(accept).join(',')
    picker.current.click()
  }
  function importList(list: File[], asr = false, keepMedia = false) {
    close()
    void run(asr ? '正在提取画面并分段转写…' : '正在读取资料…', async (signal) => {
      const chunks: string[] = [],
        assets: Asset[] = [],
        warnings: string[] = []
      for (const f of list) {
        const result = isMedia(f) ? await readMedia(f, asr, keepMedia, signal) : await readDocument(f)
        if (signal.aborted) return
        if (result.text) chunks.push(result.text)
        assets.push(...result.assets)
        if (result.warning) warnings.push(result.warning)
      }
      add(chunks.join('\n\n'), assets)
      if (warnings.length) toast(warnings.join(' '))
    })
  }
  function pick(list: File[]) {
    if (!list.length || working) return
    if (list.some(isMedia)) {
      queue(list)
      retain(false)
      speak(false)
      show('media')
    } else importList(list)
  }
  function openLink(value = '') {
    setArticle(undefined)
    link(value)
    excerpt('')
    show('link')
    error('')
  }
  function handleLink(extract: boolean) {
    const href = plainUrl(url)
    if (!href) return error('请输入完整的 HTTP 或 HTTPS 网址。')
    void run('正在提取文章…', async (signal) => {
      const result = extract
        ? await api<Link & { content: string }>('article', { url: href, engine: articleEngine }, signal)
        : { url: href, title: new URL(href).hostname, content: notes }
      if (signal.aborted) return
      add(
        [extract ? '## ' + result.title : '', result.content].filter(Boolean).join('\n'),
        [],
        [{ url: result.url, title: result.title }],
        extract && plainUrl(d.content) === href ? '' : d.content,
      )
      close()
    })
  }
  function begin(ai: boolean) {
    consent(false)
    choose([])
    if (!ai && d.mode === 'research') return error('研究助手需要联网检索，请切换为思维辅助或先连接服务。')
    if (!dirty) return error('请先写下想法，或添加一份资料。')
    if (ai && d.mode === 'research') {
      const hasProject = d.extra.links.some((l) => l.url.startsWith('https://github.com/'))
      search(query || (hasProject ? '' : titleFor(d)))
      show('research')
      return
    }
    if (ai) {
      show('ai')
      return
    }
    organize(ai)
  }
  function organize(ai: boolean) {
    if (ai && !aiModel.ready && aiModel.engine !== 'deepseek') return settings()
    if (ai && !dialog && lastEngine.current !== JSON.stringify(route)) return begin(true)
    close()
    void run(ai ? aiModel.label + ' 正在梳理…' : '正在整理…', async (signal) => {
      const source = d.source || d.content || titleFor(d)
      const feedback = reply.trim() ? [d.feedback, ...d.questions, '用户补充：' + reply].join('\n') : d.feedback
      let result: Proposal
      if (ai) {
        const images = []
        for (const a of (omitImages ? [] : assetList).filter((x) => x.mime.startsWith('image/')).slice(0, 32)) {
          if (signal.aborted) return
          images.push(await forAI(a))
        }
        result = await api<Proposal>(
          'organize',
          {
            source,
            target: d.folder,
            mode: d.mode,
            query,
            images,
            feedback,
            merge: !!d.integrating,
            ...route,
            includeLibrary: allowContext,
            related: allowContext ? chosen : [],
            draft: { title: d.title, folder: d.folder, content: d.content },
          },
          signal,
        )
      } else if (reply.trim()) {
        result = {
          title: d.title,
          folder: d.folder,
          content: d.content + '\n\n## 补充信息\n' + reply.trim(),
          questions: [],
        }
      } else result = localProposal(d)
      if (signal.aborted) return
      if (ai) lastEngine.current = JSON.stringify(route)
      remember(d)
      patch({
        ...d,
        title: result.title,
        folder: result.folder,
        content: withImages(result.content, assetList),
        relation: result.relation || '',
        questions: result.questions,
        method: ai ? 'ai' : 'local',
        engineName: ai ? aiModel.label : undefined,
        source,
        feedback,
        extra: {
          ...d.extra,
          review: result.review ?? d.extra.review,
          links: linkUnion(result.links ?? [], d.extra.links),
        },
      })
      answer('')
      view(true)
      edit(true)
      expand(false)
      window.scrollTo(0, 0)
    })
  }
  function request() {
    if (db.settings.offline)
      return error('当前仅使用本机资料。可直接保存，或在「设置 → 数据」中允许联网后再用 AI。')
    if (!dirty) {
      text.current?.focus()
      return error('请先写下想法，或添加一份资料。')
    }
    if (!d.content.trim() && !assetList.some((a) => a.mime.startsWith('image/')))
      return error('目前只有网址或音视频原件。请先提取文章、转写音轨，或补充文字或截图。')
    if (plainUrl(d.content)) return openLink(d.content.trim())
    if (!aiModel.ready && aiModel.engine !== 'deepseek') settings()
    else if (!aiModel.ready) setup(begin)
    else begin(true)
  }
  function manual() {
    if (!dirty) return error('请先写下想法，或添加一份资料。')
    patch({ title: titleFor(d), content: withImages(d.content, assetList) })
    edit(true)
    expand(false)
    view(false)
    window.scrollTo(0, 0)
  }
  function submit() {
    if (!d.title.trim() || !dirty) return error('请填写标题并添加内容。')
    if (reply.trim() && !confirm('补充信息尚未应用，仍要只保存当前正文吗？')) return
    if (d.merge && !confirm('将更新当前笔记，并把《' + d.merge.title + '》移入回收站，确认合并？')) return
    void run('正在保存…', async () => save(d))
  }
  const typeMenu = (
    <div className="mode">
      <button className="quiet" title="整理模式" aria-expanded={menu} onClick={() => toggle(!menu)}>
        <ModeIcon />
        {modes[d.mode]}
        <ChevronDown size={14} />
      </button>
      {menu && (
        <div className="popup">
          {(Object.keys(modes) as Mode[]).map((k) => {
            const Icon = modeIcons[k]
            return (
              <button
                key={k}
                onClick={() => {
                  patch({ mode: k })
                  toggle(false)
                }}
              >
                <Icon />
                <span>
                  {modes[k]}
                  <small>{modeText[k]}</small>
                </span>
                {d.mode === k && <Check />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
  const clips = !!(assetList.length || d.extra.links.length) && (
    <div className="clips">
      {assetList.map((a) => (
        <span className="clip" key={a.key}>
          <button
            title={a.name + ' · 点击插入到光标处'}
            onClick={() => {
              if (!a.mime.startsWith('image/')) return
              const at = text.current?.selectionStart ?? d.content.length
              const tag = picture(a)
              const remove = (v: string) =>
                v.replace(new RegExp('!\\[[^\\]]*\\]\\(media-' + a.key + '\\)', 'g'), '')
              patch({
                content: remove(d.content.slice(0, at)) + '\n\n' + tag + '\n\n' + remove(d.content.slice(at)),
              })
              view(false)
            }}
          >
            {a.mime.startsWith('image/') ? <img src={assetUrl(a)} /> : <Film />}
            <span>{a.name}</span>
          </button>
          <button
            aria-label={'移除 ' + a.name}
            onClick={() =>
              patch({
                content: d.content.replace(new RegExp('!\\[[^\\]]*\\]\\(media-' + a.key + '\\)', 'g'), ''),
                extra: { ...d.extra, assets: assetList.filter((x) => x !== a) },
              })
            }
          >
            <X />
          </button>
        </span>
      ))}
      {d.extra.links.map((l) => (
        <span className="clip" key={l.url}>
          <a href={l.url} target="_blank" rel="noreferrer">
            <Link2 />
            {l.title}
          </a>
          <button aria-label="移除来源" onClick={() => extra({ links: d.extra.links.filter((x) => x !== l) })}>
            <X />
          </button>
        </span>
      ))}
    </div>
  )
  const area = (
    <textarea
      ref={text}
      aria-label="笔记正文"
      value={d.content}
      maxLength={150000}
      disabled={!!working}
      placeholder="写下你的想法，或粘贴截图、文章链接…"
      onChange={(e) => patch({ content: e.target.value })}
      onPaste={(e) => {
        if (e.clipboardData.files.length) {
          e.preventDefault()
          pick(Array.from(e.clipboardData.files))
        } else if (plainUrl(e.clipboardData.getData('text/plain'))) {
          e.preventDefault()
          openLink(e.clipboardData.getData('text/plain'))
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          request()
        }
      }}
    />
  )
  const organizeBtn = (
    <button
      className={editing ? 'secondary purple' : 'primary organize'}
      onClick={request}
      disabled={!!working}
      title="AI 整理 (Ctrl + Enter)"
    >
      <Sparkles />
      AI 整理
    </button>
  )
  const alert = err && (
    <p role="alert">
      {err}{' '}
      {retry && d.mode === 'research' && (
        <span className="line flex-wrap">
          <button
            className="link"
            onClick={() => {
              setSearch(retry.search)
              setVision(retry.vision)
              error('')
              show('research')
            }}
          >
            更换检索服务
          </button>
          <button
            className="link"
            onClick={() => {
              setVision(retry.vision)
              patch({ mode: 'faithful' })
              show('ai')
            }}
          >
            只整理已有材料
          </button>
        </span>
      )}
      {err.includes('密钥') && (
        <button className="link" onClick={settings}>
          打开设置
        </button>
      )}
    </p>
  )
  const research = dialog === 'research'
  const articleUrl = dialog === 'link' && plainUrl(url)
  const wechat = articleUrl && new URL(articleUrl).hostname === 'mp.weixin.qq.com'
  return (
    <div
      className={'desk' + (full ? ' expanded' : '') + (dragging ? ' drag' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        drag(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) drag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        pick(Array.from(e.dataTransfer.files))
      }}
    >
      <input
        hidden
        type="file"
        multiple
        ref={picker}
        onChange={(e) => {
          pick(Array.from(e.target.files || []))
          e.target.value = ''
        }}
      />
      {!editing ? (
        <div className="capture">
          <div className="intro">
            <PaperPlane />
            <h1>今天想记点什么？</h1>
          </div>
          <section className="composer">
            <button
              className="icon stretch"
              title={full ? '收起输入区' : '展开输入区'}
              onClick={() => expand(!full)}
            >
              {full ? <Minimize2 /> : <Maximize2 />}
            </button>
            {area}
            {clips}
            <footer>
              <button className="icon add" title="添加附件" onClick={() => openFile()}>
                <CirclePlus />
              </button>
              <i />
              {typeMenu}
              <Picker s={db.settings} disabled={!!working} />
              <span className="grow" />
              <button className="manual" onClick={manual} disabled={!!working}>
                直接保存
              </button>
              {organizeBtn}
            </footer>
          </section>
          {!dialog && alert}
          <div className="imports">
            <button onClick={() => openFile('image')}>
              <ImagePlus />
              图片
            </button>
            <button onClick={() => openFile('doc')}>
              <FileText />
              文档
            </button>
            <button onClick={() => openFile('media')}>
              <Film />
              音视频
            </button>
            <button onClick={() => openLink(plainUrl(d.content))}>
              <Link2 />
              文章链接
            </button>
            {db.settings.local && (
              <button onClick={() => show('github')} disabled={!!working}>
                <Github />
                GitHub
              </button>
            )}
          </div>
        </div>
      ) : (
        <article className="sheet">
          <div className="line">
            <button
              className="quiet"
              onClick={() => {
                if (d.original) {
                  if (confirm('放弃此次编辑并返回原笔记？')) cancel()
                } else {
                  edit(false)
                  view(false)
                }
              }}
            >
              <ArrowLeft />
              返回
            </button>
            {d.method && <small>{d.method === 'ai' ? d.engineName : '本地规则'} · 待确认</small>}
            <span className="grow" />
            {previous && (
              <button
                className="icon"
                title="回到上一版"
                onClick={() => {
                  setDraft(previous)
                  remember(undefined)
                  answer('')
                  view(false)
                }}
              >
                <Undo2 />
              </button>
            )}
            <button className="quiet" onClick={() => view(!preview)}>
              {preview ? (
                <>
                  <PencilLine />
                  编辑正文
                </>
              ) : (
                <>
                  <BookOpen />
                  预览
                </>
              )}
            </button>
          </div>
          <input
            aria-label="笔记标题"
            className="title"
            placeholder="笔记标题"
            maxLength={120}
            value={d.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
          <div className="meta">
            <Folder />
            <input
              aria-label="目录"
              placeholder="未分类"
              value={d.folder}
              onChange={(e) => patch({ folder: e.target.value })}
              list="folders"
              maxLength={65}
              title="输入或选择目录，使用 / 分隔两级"
            />
            <datalist id="folders">
              {db.folders.map((f) => (
                <option key={f.id}>{f.name}</option>
              ))}
            </datalist>
            <select
              aria-label="复查周期"
              value={d.extra.review}
              onChange={(e) => extra({ review: Number(e.target.value) })}
            >
              {[...new Set([...dayOptions, d.extra.review])].map((n) => (
                <option key={n} value={n}>
                  {n ? n + ' 天后复查' : '长期保留'}
                </option>
              ))}
            </select>
            <span className="grow" />
            {d.original && (
              <button className="link" onClick={() => diff(!compare)}>
                {compare ? '关闭对照' : '对照原文'}
              </button>
            )}
            {!!matches.length && (
              <button
                className="link nearby"
                onClick={() => relatedBlock.current?.scrollIntoView({ block: 'center' })}
              >
                查看相关笔记 ({matches.length})
              </button>
            )}
          </div>
          {d.integrating && (
            <p className="callout">
              {d.method !== 'ai' && '新旧内容已放入草稿。点「AI 整理」可合并重复观点、核对变化并标出分歧。'}
              {d.merge
                ? '确认合并后，本篇将更新，《' + d.merge.title + '》将移入回收站。'
                : d.original && '确认保存后将更新《' + d.original.title + '》。'}
            </p>
          )}
          {compare && d.original && (
            <section className="compare">
              <h3>更新前 · {d.original.title}</h3>
              <RenderNote content={d.original.content} extra={d.original.extra} />
            </section>
          )}
          {preview ? (
            <RenderNote content={d.content} extra={d.extra} />
          ) : (
            <>
              {area}
              {clips}
              <div className="line">
                <button className="quiet" onClick={() => openFile()}>
                  <Paperclip />
                  添加附件
                </button>
                <button className="quiet" onClick={() => openLink()}>
                  <Link2 />
                  文章链接
                </button>
                {db.settings.local && (
                  <button className="quiet" disabled={!!working} onClick={() => show('github')}>
                    <Github /> GitHub
                  </button>
                )}
                <span className="grow" />
                <small>{d.content.length} 字符</small>
              </div>
            </>
          )}
          {d.relation && <p className="callout">{d.relation}</p>}
          {d.method && (
            <section className="questions">
              <h3>
                <Sparkles />
                {d.questions.length ? '再补充一点？' : '继续完善'}
                <small>可选</small>
              </h3>
              {d.questions.map((q, i) => (
                <p key={i}>{q}</p>
              ))}
              <div className="line">
                <textarea
                  rows={1}
                  aria-label="补充回答"
                  placeholder={d.method === 'ai' ? '回答问题或输入修改要求…' : '添加补充信息…'}
                  value={reply}
                  maxLength={4000}
                  onChange={(e) => answer(e.target.value)}
                />
                <button
                  className="link"
                  disabled={!reply.trim() || !!working}
                  onClick={() => organize(d.method === 'ai')}
                >
                  {d.method === 'ai' ? '继续整理' : '添加到正文'}
                </button>
              </div>
            </section>
          )}
          {(d.source || d.extra.record) && (
            <details>
              <summary>查看原始记录</summary>
              <div className="source">{d.source || d.extra.record}</div>
            </details>
          )}
          {(d.source || d.original?.extra.record) && (
            <label className="record-choice">
              <input
                type="checkbox"
                checked={!!d.extra.record}
                onChange={(e) =>
                  extra({ record: e.target.checked ? d.original?.extra.record || d.source : '' })
                }
              />
              {d.original?.extra.record ? '保留已存的原始记录' : '同时保存整理前的文字'}（分享时隐藏）
            </label>
          )}
          {!!matches.length && (
            <div className="matches" ref={relatedBlock}>
              <h3>可能相关的笔记</h3>
              {matches.map((n) => (
                <div className="result" key={n.id}>
                  <span>
                    {n.title}
                    <small>{n.content.slice(0, 70)}</small>
                  </span>
                  <button
                    className="link"
                    onClick={() =>
                      extra({
                        related: d.extra.related.includes(n.id)
                          ? d.extra.related.filter((x) => x !== n.id)
                          : [...d.extra.related, n.id],
                      })
                    }
                  >
                    {d.extra.related.includes(n.id) ? '取消关联' : '关联'}
                  </button>
                  {!d.original && (
                    <button
                      className="link"
                      onClick={() => {
                        remember(d)
                        setDraft(mergeInto(n, d, db))
                        answer('')
                        diff(true)
                        window.scrollTo(0, 0)
                      }}
                    >
                      更新此篇
                      <ArrowUpRight />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="sheet-bottom">
            {stale && (
              <div className="conflict">
                原笔记已在其他窗口更改。你可以保留当前草稿，另存为新笔记。
                <button
                  className="link"
                  onClick={() =>
                    patch({
                      original: undefined,
                      merge: undefined,
                      integrating: undefined,
                      title: (d.title + '（副本）').slice(0, 120),
                    })
                  }
                >
                  转为新笔记
                </button>
              </div>
            )}
            {!dialog && alert}
            <footer>
              {typeMenu}
              <Picker s={db.settings} disabled={!!working} />
              <span className="grow" />
              {organizeBtn}
              <button className="primary" disabled={!!working || stale} onClick={submit}>
                <Check />
                {d.merge ? '确认合并' : '确认保存'}
              </button>
            </footer>
          </div>
        </article>
      )}
      {dragging && <div className="drop">松开以添加资料</div>}
      {working && !dialog && (
        <div className="drop busy">
          <Loader />
          {working}
          {working !== '正在保存…' && (
            <button className="secondary" onClick={() => pending.current?.abort()}>
              取消
            </button>
          )}
        </div>
      )}
      {dialog === 'link' && (
        <Modal
          label="添加文章"
          close={() => {
            pending.current?.abort()
            close()
          }}
        >
          <ModalHeader
            close={() => {
              pending.current?.abort()
              close()
            }}
          >
            添加文章链接
          </ModalHeader>
          <div className="body stack">
            <input
              data-focus
              placeholder="公众号、今日头条或其他网页链接"
              value={url}
              onChange={(e) => link(e.target.value)}
            />
            <textarea
              rows={5}
              placeholder="可直接粘贴文章正文，或仅保留网址"
              value={notes}
              onChange={(e) => excerpt(e.target.value)}
            />
            <p>
              {wechat
                ? '直接从微信读取公开文章的文字，无需 DeepSeek 密钥。若微信要求验证，请粘贴正文或添加截图。'
                : '公众号公开文章可直接读取。提取其他网页会将网址交给下方服务，也可直接粘贴正文。'}
            </p>
            {!wechat && db.settings.local && (
              <label className="plan-row">
                本次网页提取
                <select
                  aria-label="本次网页提取"
                  disabled={!!working}
                  value={articleAllowed ? articleEngine : ''}
                  onChange={(e) => setArticle(e.target.value as Engine)}
                >
                  {!articleAllowed && (
                    <option value="" disabled>
                      另选提取服务
                    </option>
                  )}
                  <EngineOptions s={db.settings} only={['kimi', 'deepseek']} />
                </select>
              </label>
            )}
            {working && <p>{working}</p>}
            {alert}
          </div>
          <footer>
            <button className="secondary" disabled={!!working} onClick={() => handleLink(false)}>
              {notes ? '导入正文' : '仅保留网址'}
            </button>
            {wechat || (articleAllowed && ready(db.settings, articleEngine)) ? (
              <button disabled={!!working} className="primary" onClick={() => handleLink(true)}>
                提取文章
              </button>
            ) : (
              <button className="primary" disabled={!articleAllowed} onClick={settings}>
                {articleAllowed ? '配置 ' + labels[articleEngine] : '请选择提取服务'}
              </button>
            )}
          </footer>
        </Modal>
      )}
      {dialog === 'github' && (
        <GitHubImport offline={db.settings.offline} close={close} add={(body, link) => add(body, [], [link])} />
      )}
      {dialog === 'media' && (
        <Modal label="导入音视频" close={close}>
          <ModalHeader close={close}>导入音视频</ModalHeader>
          <div className="body stack">
            <b>{files.map((f) => f.name).join('、')}</b>
            <p>本机提取最多 8 张代表画面。原文件不会被修改。每个文件最长 2 小时，最大 250 MB。</p>
            <label>
              <input
                type="checkbox"
                checked={keep}
                onChange={(e) => retain(e.target.checked)}
                disabled={files.some(
                  (f) =>
                    f.size > 80 * 1024 * 1024 ||
                    ![
                      'video/mp4',
                      'video/webm',
                      'audio/mpeg',
                      'audio/wav',
                      'audio/ogg',
                      'video/quicktime',
                      'audio/mp4',
                      'video/x-matroska',
                    ].includes(f.type),
                )}
              />
              同时保存原件（常见格式，单个 80 MB 内）
            </label>
            <label>
              <input
                type="checkbox"
                disabled={!db.settings.configured}
                checked={speech}
                onChange={(e) => speak(e.target.checked)}
              />
              发送音轨至 DeepSeek 分段转写，按量计费
            </label>
            {!db.settings.configured && (
              <button className="link" onClick={settings}>
                配置转写密钥
              </button>
            )}
          </div>
          <footer>
            <button onClick={close}>取消</button>
            <button className="primary" onClick={() => importList(files, speech, keep)}>
              开始导入
            </button>
          </footer>
        </Modal>
      )}
      {(research || dialog === 'ai') && (
        <Modal label="整理范围" close={close}>
          <ModalHeader close={close}>{modes[d.mode]}</ModalHeader>
          <div className="body stack">
            <p>
              本轮文字、草稿和整理规范交给 <strong>{aiModel.label}</strong>
              {aiModel.engine === 'chatgpt' ? ' · ' + aiModel.model?.name : ''}。确认保存前不会写入笔记库。
            </p>
            {hasPictures && (
              <>
                {db.settings.local && (
                  <label className="plan-row">
                    本次读图
                    <select
                      aria-label="本次读图"
                      value={vision}
                      onChange={(e) => setVision(e.target.value as Engine | 'skip')}
                    >
                      {vision === 'kimicode' && (
                        <option value="kimicode" disabled>
                          Kimi Code 请另选读图服务
                        </option>
                      )}
                      <option value="skip">只用文字，保留原图</option>
                      <EngineOptions s={db.settings} only={['chatgpt', 'codex', 'kimi', 'deepseek']} />
                    </select>
                  </label>
                )}
                <small>
                  {omitImages
                    ? '不发送图片，请确保有可用正文。'
                    : vision === 'kimicode'
                      ? '请为图片选择读图服务。'
                      : !ready(db.settings, vision)
                        ? '请先在设置中连接 ' + labels[vision] + '。'
                        : '最多 32 张缩放图片发送给 ' +
                          labels[vision] +
                          (vision === 'deepseek' ? ' Flash' : '') +
                          (vision === aiModel.engine ? '。' : '，解读文字交给 ' + aiModel.label + '。')}
                </small>
              </>
            )}
            {research && (
              <>
                {db.settings.local && (
                  <label className="plan-row">
                    本次联网检索
                    <select
                      aria-label="本次联网检索"
                      value={searchEngine}
                      onChange={(e) => setSearch(e.target.value as Engine | 'github')}
                    >
                      <EngineOptions s={db.settings} />
                      <option value="github">GitHub · 他人公开项目和代码</option>
                    </select>
                  </label>
                )}
                <label>本次联网检索词</label>
                <input data-focus value={query} maxLength={300} onChange={(e) => search(e.target.value)} />
                <small>
                  检索词交给{' '}
                  {searchEngine === 'github'
                    ? 'GitHub，仅搜索他人的公开项目和代码，需登录 GitHub CLI'
                    : labels[searchEngine]}
                  。请先删除私密信息。搜索结果交给 {aiModel.label}
                  ，可能消耗额度。
                  {!searchReady && '请先连接该服务或更换本次检索选项。'}
                </small>
              </>
            )}
            {[aiModel.engine, hasPictures && vision, research && searchEngine].includes('kimicode') && (
              <small>Kimi Code CLI 可能在本机保留会话记录。</small>
            )}
            <label>
              <input type="checkbox" checked={allowContext} onChange={(e) => consent(e.target.checked)} />
              参考目录、个人偏好和我选中的旧笔记
            </label>
            {d.integrating && <small>本次草稿已包含你选择的新旧内容，将一并发送给模型。</small>}
            {!allowContext && !d.integrating && <small>默认独立整理，不引用库中其他笔记。</small>}
            {allowContext &&
              matches.map((n) => (
                <label key={n.id}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(n.id)}
                    onChange={(e) =>
                      choose(e.target.checked ? [...chosen, n.id] : chosen.filter((id) => id !== n.id))
                    }
                  />
                  {n.title}
                </label>
              ))}
          </div>
          <footer>
            <button onClick={close}>取消</button>
            <button
              disabled={
                (research && (!query.trim() || !searchReady)) ||
                (hasPictures &&
                  (omitImages ? !d.content.trim() : vision === 'kimicode' || !ready(db.settings, vision)))
              }
              className="primary"
              onClick={() => organize(true)}
            >
              开始整理
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}
