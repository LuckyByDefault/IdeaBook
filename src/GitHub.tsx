import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Github } from 'lucide-react'
import { Modal, ModalHeader } from './Controls'
import { api, message, type Link } from './model'

type Repo = { name: string; url: string; summary: string; language?: string }
type Listing = { login?: string; repos: Repo[]; code?: Repo[]; partial?: boolean }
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
        <strong>我的公开仓库</strong>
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
            {value && !data?.repos.some((r) => r.name === value) && <option value={value}>{value}</option>}
            {data?.repos.map((r) => (
              <option key={r.name} value={r.name}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <small>
        {data?.login && '已连接 ' + data.login + '。'}使用本机 GitHub CLI 只读访问。每次可用最新的 README
        摘录，搭配最多两篇笔记。
      </small>
    </>
  )
}

export function GitHubImport({ close, add }: { close: () => void; add: (text: string, link: Link) => void }) {
  const [query, change] = useState('')
  const [data, set] = useState<Listing>()
  const [preview, view] = useState<Readme>()
  const [error, report] = useState('')
  const [pending, busy] = useState(false)
  const task = useRef<AbortController>(undefined)
  useEffect(() => () => task.current?.abort(), [])
  async function request(action: 'mine' | 'search' | 'read', name?: string) {
    if (task.current) return
    const controller = new AbortController()
    task.current = controller
    busy(true)
    report('')
    try {
      if (action === 'read') view(await api<Readme>('github', { action, name }, controller.signal))
      else set(await api<Listing>('github', { action, query: query.trim() }, controller.signal))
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
            <h3>{preview.name}</h3>
            <a href={preview.url} target="_blank" rel="noreferrer">
              查看原文 <ArrowUpRight />
            </a>
            <pre>{preview.text}</pre>
            <small>
              {preview.truncated ? '已截取前 2 万字符。' : ''}只添加到当前草稿，确认保存后才会进入知识库。
            </small>
          </>
        ) : (
          <>
            <div className="line flex-wrap">
              <button className="secondary" disabled={pending} onClick={() => request('mine')}>
                我的公开仓库
              </button>
              <small>
                {data?.login ? '已连接 ' + data.login : '需在本机安装 GitHub CLI 并运行 gh auth login'}
              </small>
            </div>
            <div className="line">
              <input
                data-focus
                maxLength={72}
                aria-label="公开项目检索词"
                placeholder="输入公开主题词，如 spaced repetition"
                value={query}
                onChange={(e) => change(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && query.trim()) void request('search')
                }}
              />
              <button className="primary" disabled={pending || !query.trim()} onClick={() => request('search')}>
                搜索公开项目和代码
              </button>
            </div>
            <small>仅向 GitHub 发送检索词或所选仓库名。请勿输入个人信息。代码仅供阅读，不会执行。</small>
            {pending && <p>正在读取 GitHub…</p>}
            {data && (
              <>
                <h3>{data.login ? '我的公开仓库' : '公开项目'}</h3>
                {data.partial && <small>GitHub 只返回了部分结果。</small>}
                {!data.repos.length && <small>没有匹配的公开仓库。</small>}
                {data.repos.map((r) => (
                  <button
                    key={r.url}
                    className="result"
                    disabled={pending}
                    onClick={() => request('read', r.name)}
                  >
                    <span>
                      {r.name}
                      <small>{r.summary || r.language || '读取项目说明'}</small>
                    </span>
                    <span>README</span>
                  </button>
                ))}
                {data.code && <h3>公开代码片段</h3>}
                {data.code?.map((file) => (
                  <button
                    key={file.url}
                    className="result"
                    disabled={pending}
                    onClick={() => view({ ...file, text: '~~~\n' + file.summary + '\n~~~', truncated: false })}
                  >
                    <span>
                      {file.name}
                      <small>{file.summary.slice(0, 120)}</small>
                    </span>
                  </button>
                ))}
                {data.code?.length === 0 && <small>没有可展示的公开代码片段。</small>}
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
