import { useEffect, useMemo, useState } from 'react'
import {
  Clock3,
  FileText,
  History,
  LibraryBig,
  PanelTopOpen,
  PencilLine,
  RotateCcw,
  Search,
  Share2,
  Star,
  Trash2,
} from 'lucide-react'
import {
  api,
  due,
  formatDate,
  inLibrary,
  message,
  rank,
  similar,
  type Library,
  type Note,
  type Panel,
} from './model'
import { Modal, ModalHeader, RenderNote } from './Controls'
import { Picker, useEngine } from './Models'

type Open = (n: Note) => void
type Ops = {
  act: (action: string, n: Note) => void
  combine: (a: Note, b: Note) => void
  open: Open
  db: Library
}
type Dialog = { db: Library; open: Open; close: () => void }
export function Reader({
  n,
  db,
  act,
  combine,
  open,
  edit,
  related,
  show,
}: Ops & {
  n: Note
  edit: (research: boolean) => void
  related: Note[]
  show: (p: Panel) => void
}) {
  const links = inLibrary(db).filter((x) => n.extra.related.includes(x.id) || x.extra.related.includes(n.id))
  const suggested = related.filter((x) => !links.includes(x))
  return (
    <article className="sheet reader">
      <div className="line tools">
        <button className="icon" title={n.starred ? '取消收藏' : '收藏'} onClick={() => act('star', n)}>
          <Star className={n.starred ? 'gold' : ''} />
        </button>
        <button className="icon" title="历史版本" onClick={() => show('history')}>
          <History />
        </button>
        <button
          className="icon"
          title="移至回收站"
          onClick={() => {
            if (confirm('将《' + n.title + '》移至回收站？')) act('trash', n)
          }}
        >
          <Trash2 />
        </button>
        <span className="grow" />
        <button className="secondary" onClick={() => show('share')}>
          <Share2 />
          分享
        </button>
        <button className="primary" onClick={() => edit(false)}>
          <PencilLine />
          编辑
        </button>
      </div>
      <h1>{n.title}</h1>
      <div className="meta">
        <span>{new Date(n.updated).toLocaleString('zh-CN')} 更新</span>
        <span>{due(n) ? '待复查' : n.extra.review ? n.extra.review + ' 天复查' : '长期保留'}</span>
        <button className="link" onClick={() => edit(true)}>
          联网复查
        </button>
      </div>
      <RenderNote content={n.content} extra={n.extra} />
      {n.extra.record && (
        <details>
          <summary>原始记录</summary>
          <div className="source">{n.extra.record}</div>
        </details>
      )}
      {[links, suggested].map(
        (set, i) =>
          !!set.length && (
            <div className="matches" key={i}>
              <h3>{i ? '可能相关' : '关联笔记'}</h3>
              {set.map((r) => (
                <div key={r.id} className="result">
                  <button onClick={() => open(r)}>
                    <FileText />
                    {r.title}
                  </button>
                  <button className="link" onClick={() => combine(n, r)}>
                    预览合并
                  </button>
                </div>
              ))}
            </div>
          ),
      )}
    </article>
  )
}
export function Review({
  db,
  close,
  done,
  act,
  combine,
  open,
  research,
}: Dialog & Ops & { done: () => Promise<void>; research: Open }) {
  const notes = inLibrary(db)
  const expired = notes.filter(due)
  const fresh = notes.filter((x) => x.updated > db.prefs.since)
  const plans = notes.filter((x) => /^- \[ \]/m.test(x.content))
  const pairs = useMemo(
    () =>
      notes.slice(0, 150).flatMap((n, i) => {
        const hits = similar(n.title + ' ' + n.content, notes.slice(i + 1)).slice(0, 2)
        return hits.map((other) => ({ n, other }))
      }),
    [db.notes],
  )
  const [err, error] = useState('')
  return (
    <Modal label="整理回顾" close={close} size="wide">
      <ModalHeader close={close}>
        <Clock3 />
        整理回顾
      </ModalHeader>
      <div className="body stack">
        <p>
          自 {formatDate(db.prefs.since)} 以来，新增或更新 {fresh.length} 篇。共 {notes.length} 篇，
          {expired.length} 篇到期，{pairs.length} 组内容相似。
        </p>
        <section>
          <h3>待复查</h3>
          {!expired.length && <small>目前没有到期的笔记</small>}
          {expired.map((n) => (
            <div key={n.id} className="result flex-wrap">
              <button onClick={() => open(n)}>{n.title}</button>
              <button className="link" onClick={() => act('renew', n)}>
                仍有效
              </button>
              <button className="link" onClick={() => research(n)}>
                联网复查
              </button>
              <button
                className="icon"
                title="移至回收站"
                onClick={() => {
                  if (confirm('移至回收站？')) act('trash', n)
                }}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </section>
        <section>
          <h3>相似内容</h3>
          {!pairs.length && <small>暂无合并建议</small>}
          {pairs.map(({ n, other }) => (
            <div className="result" key={n.id + other.id}>
              <span>
                {n.title}
                <small>{other.title}</small>
              </span>
              <button className="link" onClick={() => combine(other, n)}>
                预览合并
              </button>
            </div>
          ))}
        </section>
        {[plans, fresh].map(
          (set, i) =>
            !!set.length && (
              <section key={i}>
                <h3>{i ? '最近变化' : '含未完成事项'}</h3>
                {set.map((n) => (
                  <button className="result" key={n.id} onClick={() => open(n)}>
                    <FileText />
                    {n.title}
                  </button>
                ))}
              </section>
            ),
        )}
        {err && <p role="alert">{err}</p>}
      </div>
      <footer>
        <button onClick={close}>稍后查看</button>
        <button className="primary" onClick={() => done().catch((e) => error(message(e)))}>
          完成本次回顾
        </button>
      </footer>
    </Modal>
  )
}
export function Ask({ db, open, close, settings }: Dialog & { settings: () => void }) {
  const [q, query] = useState(''),
    [answer, result] = useState(''),
    [sources, set] = useState<Note[]>([]),
    [waiting, busy] = useState(false)
  const notes = inLibrary(db)
  const engine = useEngine(db.settings, 'ask')
  const [ai, useAI] = useState(true)
  async function send() {
    if (!q.trim() || waiting) return
    const hits = rank(q, notes)
      .slice(0, 6)
      .map((x) => x.note)
    const selected = hits.length ? hits : notes.slice(0, 6)
    set(selected)
    result('')
    if (!ai || !engine.ready || !hits.length)
      return result(hits.length ? '按相关性找到以下笔记。' : '没有匹配关键词，以下是最近的笔记，未发送给模型。')
    busy(true)
    try {
      const data = await api<{ answer: string; ids: string[] }>('answer', {
        ...engine.params,
        question: q,
        ids: selected.map((x) => x.id),
      })
      result(data.answer)
    } catch (e) {
      result(message(e))
    } finally {
      busy(false)
    }
  }
  return (
    <Modal label="知识库问答" close={close} size="wide">
      <ModalHeader close={close}>
        <LibraryBig />
        知识库问答
      </ModalHeader>
      <div className="body stack">
        {notes.length ? (
          <>
            <div className="line">
              <input
                data-focus
                placeholder="想从笔记中了解什么？"
                value={q}
                maxLength={2000}
                onChange={(e) => query(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) void send()
                }}
              />
              <button className="primary" disabled={!q.trim() || waiting} onClick={send}>
                <Search />
                {waiting ? '检索中…' : ai && engine.ready ? '提问' : '搜索'}
              </button>
            </div>
            <Picker s={db.settings} ask disabled={waiting} />
            {engine.ready ? (
              <label>
                <input type="checkbox" checked={ai} onChange={(e) => useAI(e.target.checked)} />向{' '}
                {engine.label}
                发送问题、个人偏好和最多 6 篇笔记的摘录
              </label>
            ) : (
              <p>
                当前使用本地检索。
                <button className="link" onClick={settings}>
                  配置 {engine.label}
                </button>{' '}
                后可生成带出处的回答。
              </p>
            )}
            {answer && <RenderNote content={answer} />}
            {sources.map((n, i) => (
              <button className="result" key={n.id} onClick={() => open(n)}>
                <span>
                  [{i + 1}] {n.title}
                  <small>{n.content.slice(0, 145)}</small>
                </span>
              </button>
            ))}
          </>
        ) : (
          <p className="hint">还没有可以引用的资料，保存第一篇笔记后就能在这里提问。</p>
        )}
      </div>
    </Modal>
  )
}
export function Versions({ n, close, restore }: { n: Note; close: () => void; restore: Open }) {
  const [list, set] = useState<Note[]>(),
    [err, error] = useState('')
  useEffect(() => {
    api<Note[]>('history/' + n.id)
      .then(set)
      .catch((e) => error(message(e)))
  }, [n.id])
  return (
    <Modal label="历史版本" close={close} size="wide">
      <ModalHeader close={close}>
        <History />
        历史版本
      </ModalHeader>
      <div className="body stack">
        {err && <p role="alert">{err}</p>}
        {!list?.length && (
          <p className="hint">{list ? '没有更早的版本，后续编辑会保留最近 30 版。' : '加载中…'}</p>
        )}
        {list?.map((v) => (
          <details key={v.version}>
            <summary>
              <PanelTopOpen /> {formatDate(v.updated)} · {v.title}
            </summary>
            <RenderNote content={v.content} extra={v.extra} />
            <button className="secondary" onClick={() => restore(v)}>
              <RotateCcw />
              恢复到编辑区
            </button>
          </details>
        ))}
      </div>
    </Modal>
  )
}
