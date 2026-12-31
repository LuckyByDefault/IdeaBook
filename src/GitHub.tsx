import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Github } from 'lucide-react'
import { Modal, ModalHeader } from './Controls'
import { api, message, type Link } from './model'

type Repo = { private?: boolean; name: string; url: string; summary: string; language?: string }
type Listing = {
  updated?: number
  files?: number
  skipped?: number
  login?: string
  repos: Repo[]
  code?: Repo[]
  partial?: boolean
}
type Readme = Repo & { text: string; truncated: boolean }

export function ProjectPicker({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const [data, set] = useState<Listing>()
  const [error, report] = useState('')
  const [pending, busy] = useState(false)
  async function list() {
    busy(true)
    report('')
    try {
      set(await api<Listing>('github', { action: 'mine' }))
    } catch (e) {
      report(message(e))
    } finally {
      busy(false)
    }
  }
  return (
    <>
      <div className="line flex-wrap">
        <strong>个人仓库取材</strong>
        <span className="grow" />
        <button className="link" disabled={pending} onClick={list}>
          {pending ? '连接中…' : data ? '刷新仓库' : '从 GitHub 选择'}
        </button>
      </div>
      {(data || value) && (
        <label>
          附加来源
          <span className="grow" />
          <select aria-label="灵感仓库" value={value} onChange={(e) => onChange(e.target.value)}>
            <option value="">不使用仓库</option>
            {value &&
              !data?.repos.some((r) => r.name === value && !r.private) &&
              value !== 'public:' + data?.login && (
                <option value={value}>
                  {value.startsWith('public:') ? '轮流使用我所有的公开仓库' : value}
                </option>
              )}
            {data?.login && <option value={'public:' + data.login}>轮流使用我所有的公开仓库</option>}
            {data?.repos
              .filter((r) => !r.private)
              .map((r) => (
                <option key={r.name} value={r.name}>
                  {r.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <small>
        {data?.login && '已连接 ' + data.login + '。'}自动取材仅访问本人公开仓库。每次可用一份最新 README
        摘录，搭配最多两篇笔记。
      </small>
    </>
  )
}

export function GitHubImport({
  offline,
  close,
  add,
}: {
  offline?: boolean
  close: () => void
  add: (text: string, link: Link) => void
}) {
  const [query, change] = useState('')
  const [mode, scope] = useState<'mine' | 'public'>('mine')
  const [data, set] = useState<Listing>()
  const [preview, view] = useState<Readme>()
  const [error, report] = useState('')
  const [pending, busy] = useState(false)
  const task = useRef<AbortController>(undefined)
  useEffect(() => {
    let active = true
    api<Listing>('github', { action: 'local' })
      .then((r) => {
        if (active && !task.current) set(r)
      })
      .catch((e) => {
        if (active) report(message(e))
      })
    return () => {
      active = false
      task.current?.abort()
    }
  }, [])
  async function request(
    action: 'local' | 'sync' | 'clear' | 'search' | 'read' | 'preview' | 'lookup',
    name?: string,
  ) {
    if (task.current) return
    const controller = new AbortController()
    task.current = controller
    busy(true)
    report('')
    try {
      if (action === 'read' || action === 'preview')
        view(await api<Readme>('github', { action, name }, controller.signal))
      else if (action === 'lookup') {
        const result = await api<{ login: string; results: (Repo & { excerpt: string })[] }>(
          'github',
          { action, query: query.trim() },
          controller.signal,
        )
        set({ login: result.login, repos: [], code: result.results.map((r) => ({ ...r, summary: r.excerpt })) })
      } else if (action === 'search') {
        set(await api<Listing>('github', { action, query: query.trim() }, controller.signal))
      } else {
        if (action === 'sync' || action === 'clear') {
          const prompt =
            action === 'sync'
              ? '联网读取本人全部公开及私有仓库的默认分支。更新本机仓库副本，不调用 AI。继续？'
              : '清除本机的仓库副本？已保存的笔记和 GitHub 原件不受影响。'
          if (!confirm(prompt)) return
          await api('github', { action, confirm: true }, controller.signal)
        }
        set(await api<Listing>('github', { action: 'local' }, controller.signal))
      }
    } catch (e) {
      report(message(e))
    } finally {
      task.current = undefined
      busy(false)
    }
  }
  function append() {
    if (!preview) return
    try {
      add('## ' + preview.name + '\n\n' + preview.text, { url: preview.url, title: preview.name.slice(0, 400) })
      close()
    } catch (e) {
      report(message(e))
    }
  }
  return (
    <Modal label="GitHub 资料" close={close} size="wide github-view">
      <ModalHeader close={close}>
        <Github /> GitHub 资料
      </ModalHeader>
      <div className="body stack">
        {preview ? (
          <>
            <h3>
              {preview.name}
              {preview.private && ' · 私有'}
            </h3>
            <a href={preview.url} target="_blank" rel="noreferrer">
              查看原文 <ArrowUpRight />
            </a>
            {preview.private && (
              <small>私有资料加入草稿后，后续整理可能发给 AI，保存后会进入笔记和备份。请先检查敏感信息。</small>
            )}
            <pre>{preview.text}</pre>
            <small>
              {preview.truncated ? '已截取前 2 万字符。' : ''}加入后先保留在当前草稿，确认后才保存为笔记。
            </small>
          </>
        ) : (
          <>
            <div className="tabs">
              <button
                className={mode === 'mine' ? 'active' : ''}
                disabled={pending}
                onClick={() => {
                  scope('mine')
                  change('')
                  void request('local')
                }}
              >
                我的全部仓库
              </button>
              <button
                className={mode === 'public' ? 'active' : ''}
                disabled={pending || offline}
                onClick={() => {
                  scope('public')
                  change('')
                  set(undefined)
                  report('')
                }}
              >
                他人的公开代码
              </button>
            </div>
            {mode === 'mine' ? (
              <>
                <div className="line">
                  <small>
                    {data?.updated
                      ? data.login +
                        ' · ' +
                        data.files +
                        ' 份本地文件 · ' +
                        new Date(data.updated).toLocaleString()
                      : data?.code
                        ? '正在查看本地匹配项'
                        : '首次同步需要 GitHub CLI 登录'}
                  </small>
                  <span className="grow" />
                  <button className="secondary" disabled={pending || offline} onClick={() => request('sync')}>
                    同步到本机
                  </button>
                  {!!data?.updated && (
                    <button className="link" disabled={pending} onClick={() => request('clear')}>
                      清除副本
                    </button>
                  )}
                </div>
                <small>
                  离线检索本人公开和私有仓库的源码、文档。点「同步到本机」才会联网更新。不会自动发送给 AI。
                  {data?.skipped
                    ? '已跳过 ' + data.skipped + ' 个文件，包括非文本、敏感文件或超过 256 KB 的文件。'
                    : ''}
                </small>
              </>
            ) : (
              <small>仅向 GitHub 发送下方的检索词，排除自己的仓库。请勿输入私密资料。</small>
            )}
            <div className="line">
              <input
                data-focus
                maxLength={mode === 'mine' ? 2000 : 72}
                aria-label={mode === 'mine' ? '本地仓库检索词' : '公开项目检索词'}
                placeholder={mode === 'mine' ? '查找本地代码和文档' : '输入公开主题词'}
                value={query}
                disabled={pending}
                onChange={(e) => change(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && query.trim())
                    void request(mode === 'mine' ? 'lookup' : 'search')
                }}
              />
              <button
                className="primary"
                disabled={pending || !query.trim()}
                onClick={() => request(mode === 'mine' ? 'lookup' : 'search')}
              >
                {mode === 'mine' ? '搜索本机' : '搜索公开项目和代码'}
              </button>
            </div>
            {pending && <p>正在读取资料…</p>}
            {data && !pending && (
              <>
                <h3>
                  {mode === 'mine'
                    ? data.code
                      ? '本机检索结果'
                      : '我的仓库 · ' +
                        data.repos.length +
                        ' 个（私有 ' +
                        data.repos.filter((r) => r.private).length +
                        ' 个）'
                    : '他人的公开项目'}
                </h3>
                {data.partial && <small>GitHub 只返回了部分结果。</small>}
                {!data.repos.length && !data.code && (
                  <small>请先同步仓库，即可在知识库问答中选择本地资料。</small>
                )}
                {data.repos.map((r) => (
                  <button
                    key={r.url}
                    className="result"
                    disabled={pending}
                    onClick={() => request(mode === 'mine' ? 'preview' : 'read', r.name)}
                  >
                    <span>
                      {r.name}
                      <small>{r.summary || r.language || '读取项目说明'}</small>
                    </span>
                    <span>{r.private ? '私有' : '公开'} · README</span>
                  </button>
                ))}
                {data.code && !data.login && <h3>公开代码片段</h3>}
                {data.code?.map((file) => (
                  <button
                    key={file.url}
                    className="result"
                    disabled={pending}
                    onClick={() =>
                      view({
                        ...file,
                        text: mode === 'mine' ? file.summary : '~~~\n' + file.summary + '\n~~~',
                        truncated: false,
                      })
                    }
                  >
                    <span>
                      {file.name}
                      {file.private && ' · 私有'}
                      <small>{file.summary.slice(0, 120)}</small>
                    </span>
                  </button>
                ))}
                {data.code?.length === 0 && <small>没有匹配的片段。</small>}
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        <button onClick={() => (preview ? view(undefined) : close())}>{preview ? '返回' : '取消'}</button>
        {preview && (
          <button className="primary" onClick={append}>
            添加到草稿
          </button>
        )}
      </footer>
    </Modal>
  )
}
