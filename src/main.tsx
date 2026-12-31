import { createRoot } from 'react-dom/client'
import { lazy, Suspense, useEffect, useState, useRef, type ReactNode } from 'react'
import {
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Clock3,
  Ellipsis,
  FileText,
  FolderPlus,
  Lightbulb,
  HardDrive,
  Menu,
  MessageCircleQuestion,
  PanelLeft,
  Plus,
  Search,
  Settings2,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import {
  api,
  ApiError,
  folderOf,
  formatDate,
  fresh,
  hasData,
  inLibrary,
  mergeInto,
  message,
  reminder,
  similar,
  type Draft,
  type Folder,
  type Library,
  type Note,
  type Panel,
} from './model'
import { Editor } from './Editor'
import { Reader, Review, Ask, Versions } from './Notes'
import { Settings, Connect } from './Settings'
import { FolderGlyph, Modal, ModalHeader } from './Controls'
import { Share } from './Share'
import { EngineProvider } from './Models'
import { Grant } from './Agents'
import './styles.css'
import './panels.css'
import './responsive.css'

const Daily = lazy(() => import('./Daily').then((module) => ({ default: module.Daily })))
function Brand() {
  return (
    <div className="brand">
      <img src="/mark.svg" alt="" />
      IdeaBook
    </div>
  )
}
function App() {
  const [db, setDB] = useState<Library>()
  const [locked, lock] = useState(false)
  const [offline, setOffline] = useState(false)
  const [page, setPage] = useState('')
  const [draft, setDraft] = useState<Draft>(fresh())
  const [panel, show] = useState<Panel>()
  const [small, collapse] = useState(false)
  const [drawer, toggle] = useState(false)
  const [search, query] = useState('')
  const [folds, fold] = useState<string[]>([])
  const [folder, setFolder] = useState<Folder>()
  const [tip, setTip] = useState('')
  const [now, setNow] = useState(new Date())
  const [editing, edit] = useState(false)
  const [epoch, bump] = useState(0)
  const searchBox = useRef<HTMLInputElement>(null)
  const timer = useRef<number>(undefined)
  const rev = useRef('')
  const generation = useRef(0)
  const retry = useRef<(ai: boolean) => void>(undefined)
  const busy = useRef(false)
  const request = !locked && !offline ? db?.settings.requests?.[0] : undefined
  useEffect(() => {
    if (
      !request ||
      !document.hidden ||
      typeof Notification === 'undefined' ||
      Notification.permission !== 'granted'
    )
      return
    try {
      const prompt = new Notification('IdeaBook', {
        body: '本地智能体正在申请读取，请返回笔记库选择。',
        tag: 'ideabook-access',
      })
      prompt.onclick = () => window.focus()
      return () => prompt.close()
    } catch {}
  }, [request?.id])
  const dirty = !page && (hasData(draft) || !!draft.title || !!draft.original)
  useEffect(() => {
    window.ideaDesktop?.draftState?.(dirty)
  }, [dirty])
  const notes = db ? inLibrary(db) : []
  const selected = db?.notes.find((n) => n.id === page)
  const due = !!(db && notes.length && reminder(db.prefs, now))
  const daily = db?.settings.daily
  const today = db?.ideas?.find((idea) => idea.day === daily?.today)
  const unread = today && !today.seen
  useEffect(
    () =>
      window.ideaDesktop?.onDaily(() => {
        if (!document.querySelector('dialog[open]')) show('daily')
      }),
    [],
  )
  function toast(text: string) {
    setTip(text)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setTip(''), 4200)
  }
  function load(data: Library) {
    generation.current++
    rev.current = data.revision
    setDB(data)
    setOffline(false)
    lock(false)
  }
  async function pull() {
    const g = generation.current
    try {
      const data = await api<Library & { unchanged?: boolean }>('state', undefined, undefined, rev.current)
      if (g !== generation.current) return
      if (data.unchanged) {
        setDB((prev) => prev && { ...prev, settings: data.settings })
        setOffline(false)
      } else load(data)
    } catch (e) {
      if (g !== generation.current) return
      if (e instanceof ApiError && e.status === 401) lock(true)
      else setOffline(true)
    }
  }
  useEffect(() => {
    void pull()
    const poll = () => {
      setNow(new Date())
      if (!document.hidden) void pull()
    }
    const interval = window.setInterval(poll, 20000)
    window.addEventListener('focus', poll)
    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', poll)
    }
  }, [])
  useEffect(() => {
    if (!db || locked) return
    const stream = new EventSource('/api/events')
    stream.onmessage = (e) => {
      if (e.data !== rev.current) void pull()
    }
    return () => stream.close()
  }, [!!db, locked, db?.settings.agentEnabled])
  useEffect(() => {
    if (page && db && !selected) setPage('')
  }, [db, page, selected])
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.key === 'Escape') toggle(false)
      if (
        !document.querySelector('dialog[open]') &&
        !panel &&
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k'
      ) {
        e.preventDefault()
        if (window.innerWidth <= 820) toggle(true)
        collapse(false)
        setTimeout(() => searchBox.current?.focus(), 50)
      }
    }
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('keydown', shortcut)
    if (dirty) window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('keydown', shortcut)
      window.removeEventListener('beforeunload', warn)
    }
  }, [panel, dirty])
  useEffect(() => {
    if (due && typeof Notification !== 'undefined' && Notification.permission === 'granted' && db) {
      const key = 'review-' + db.prefs.since
      if (!localStorage.getItem(key)) {
        try {
          new Notification('IdeaBook', { body: '到回顾时间了，检查需要更新或整合的笔记。', tag: 'review' })
        } catch {}
        localStorage.setItem(key, '1')
      }
    }
  }, [due])
  async function change(action: string, values: object = {}) {
    try {
      const next = await api<Library & { id?: string }>('change', { action, ...values })
      load(next)
      return next.id
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 409)) void pull()
      throw e
    }
  }
  function go(id = '', next = fresh(), force = false) {
    if (!force && dirty && !confirm('离开后会放弃当前未保存的草稿，继续吗？')) return
    setTip('')
    setPage(id)
    setDraft(next)
    show(undefined)
    toggle(false)
    edit(!!next.original || !!next.title)
    bump((v) => v + 1)
    window.scrollTo(0, 0)
  }
  async function save(d: Draft) {
    if (busy.current) return
    busy.current = true
    try {
      const id = await change('confirm', {
        id: d.original?.id,
        version: d.original?.version,
        title: d.title,
        content: d.content,
        folder: d.folder || '未分类',
        extra: d.extra,
        merge: d.merge && { id: d.merge.id, version: d.merge.version },
      })
      go(id, fresh(), true)
      query('')
      fold([])
      toast('笔记已保存')
    } finally {
      busy.current = false
    }
  }
  async function act(action: string, n: Note) {
    if (action === 'purge' && !confirm('永久删除这篇笔记及其历史版本？此操作无法撤销。')) return
    try {
      await change(action, { id: n.id, version: n.version })
      if (action === 'trash' && page === n.id) go('', fresh(), true)
      if (action !== 'star')
        toast(
          (
            {
              trash: '已移到回收站',
              restore: '已恢复笔记',
              purge: '已彻底删除',
              renew: '复查日期已顺延',
            } as Record<string, string>
          )[action] || '已更新',
        )
    } catch (e) {
      toast(message(e))
    }
  }
  const login = <Login done={load} />
  if (!db)
    return locked ? (
      login
    ) : (
      <main className="splash">
        <Brand />
        {offline ? (
          <button className="primary" onClick={pull}>
            重新连接本机服务
          </button>
        ) : (
          '正在打开笔记库…'
        )}
      </main>
    )
  const library = db
  const open = (n: Note) => go(n.id)
  function row(n: Note) {
    return (
      <button
        key={n.id}
        className={'nav-note ' + (page === n.id || (!page && draft.original?.id === n.id) ? 'active' : '')}
        onClick={() => open(n)}
        title={n.title}
      >
        <FileText />
        <span>{n.title}</span>
        {!!n.starred && <Star className="gold" />}
      </button>
    )
  }
  function manage(f?: Folder) {
    setFolder(f)
    show('folder')
  }
  function branch(name: string, full: string, children: ReactNode, item?: Folder) {
    const hidden = folds.includes(full)
    return (
      <div key={full} className="branch">
        <div className="folder-line">
          <button
            onClick={() => fold(hidden ? folds.filter((x) => x !== full) : [...folds, full])}
            aria-expanded={!hidden}
          >
            {hidden ? <ChevronRight /> : <ChevronDown />}
            <FolderGlyph color={item?.color} />
            <span>{name}</span>
          </button>
          {item && (
            <button className="icon" title={'管理目录 ' + full} onClick={() => manage(item)}>
              <Ellipsis />
            </button>
          )}
        </div>
        {!hidden && <div className="children">{children}</div>}
      </div>
    )
  }
  const sorted = [...notes].sort((a, b) => b.starred - a.starred)
  function tree() {
    if (search.trim()) {
      const results = sorted.filter((n) =>
        [n.title, n.content, folderOf(n, library), ...n.extra.links.map((l) => l.title)]
          .join(' ')
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
      )
      return results.length ? results.map(row) : <p className="hint">没有匹配的笔记</p>
    }
    const roots = [...new Set(library.folders.map((f) => f.name.split('/')[0]))]
    return roots.map((name) => {
      const find = library.folders.find((x) => x.name === name)
      return branch(
        name,
        name,
        <>
          {library.folders
            .filter((f) => f.name.startsWith(name + '/'))
            .map((f) =>
              branch(f.name.split('/')[1], f.name, sorted.filter((n) => n.folder === f.id).map(row), f),
            )}
          {sorted.filter((n) => n.folder === find?.id).map(row)}
        </>,
        find,
      )
    })
  }
  function combine(old: Note, other: Note) {
    go('', mergeInto(old, fresh(other, folderOf(other, library)), library))
  }
  function setup(start: (ai: boolean) => void) {
    retry.current = start
    show('connect')
  }
  const close = () => show(undefined)
  return (
    <div className={'shell' + (small ? ' collapsed' : '') + (drawer ? ' drawer' : '')}>
      {drawer && <button aria-label="关闭侧栏" className="scrim" onClick={() => toggle(false)} />}
      <aside>
        <Brand />
        <button className="primary create" onClick={() => go()}>
          <Plus />
          新建笔记
        </button>
        <div className="search">
          <Search />
          <input
            ref={searchBox}
            aria-label="搜索笔记"
            placeholder="搜索笔记"
            value={search}
            onChange={(e) => query(e.target.value)}
          />
          {search ? (
            <button className="icon" title="清空搜索" onClick={() => query('')}>
              <X />
            </button>
          ) : (
            <kbd>Ctrl K</kbd>
          )}
        </div>
        <div className="tree-label">
          我的笔记
          <button className="icon" title="新建目录" onClick={() => manage()}>
            <FolderPlus />
          </button>
        </div>
        <nav>
          {tree()}
          {!db.folders.length && !search && (
            <div className="empty-tree">
              <svg viewBox="0 0 70 52" width="65" fill="none" aria-hidden="true">
                <g stroke="#c1bed2" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 14q0-3 3-3h12l5 5h16q3 0 3 3v22H15z" fill="#eeecf6" />
                  <rect x="23" y="7" width="25" height="30" rx="3" transform="rotate(9 23 7)" fill="#fff" />
                  <path d="m27 14 13 2m-14 3 8 1" />
                  <path
                    d="M15 40 11 25q-.5-3 3-3h14l4 4h21q3 0 2 3l-2 11q0 3-4 3H19q-3 0-4-3Z"
                    fill="#faf9ff"
                  />
                  <path d="m52 8 2-4m2 8 4-2M6 17l-3-2" />
                </g>
              </svg>
              暂无笔记
            </div>
          )}
        </nav>
        <footer className="side-foot">
          {daily && (
            <button className="daily-nav" onClick={() => show('daily')}>
              <Lightbulb />
              每日灵感
              {unread ? <b>新</b> : daily.running ? <b>构思中</b> : daily.error ? <b>待处理</b> : null}
            </button>
          )}
          <button className="review-nav" onClick={() => show('review')}>
            <Clock3 />
            整理回顾{due && <b>待回顾</b>}
          </button>
          <button onClick={() => show('settings')}>
            <Settings2 />
            设置
          </button>
          <button className="icon bin" title="回收站" onClick={() => show('trash')}>
            <Trash2 />
          </button>
        </footer>
      </aside>
      <main>
        <header className="top">
          <button className="icon desktop" title="切换侧栏" onClick={() => collapse(!small)}>
            <PanelLeft />
          </button>
          <button className="icon mobile" title="打开侧栏" onClick={() => toggle(true)}>
            <Menu />
          </button>
          <i />
          <span className="crumb">
            {selected ? folderOf(selected, db) : draft.merge ? '合并预览' : editing ? '编辑笔记' : '新建笔记'}
          </span>
          <span className="grow" />
          <button className="status" title="存储与备份" onClick={() => show('backup')}>
            <HardDrive />
            {offline
              ? '服务未连接'
              : db.settings.offline
                ? '仅本机'
                : db.settings.remote
                  ? '已连接服务器'
                  : '本地存储'}
          </button>
          <button className="ask" onClick={() => show('ask')}>
            <MessageCircleQuestion />
            知识库问答
          </button>
        </header>
        {unread && !selected && !dirty && (
          <div className="remind idea-remind">
            <button onClick={() => show('daily')}>
              <Lightbulb />
              今天的新思路已送达，点击查看
            </button>
          </div>
        )}
        {due && !selected && !dirty && (
          <div className="remind">
            <button onClick={() => show('review')}>到回顾时间了，查看待复查和相似笔记</button>
            <button onClick={() => change('snooze').catch((e) => toast(e.message))}>明天提醒</button>
          </div>
        )}
        {selected ? (
          <Reader
            n={selected}
            db={db}
            show={show}
            open={open}
            act={act}
            combine={combine}
            related={similar(selected.title + ' ' + selected.content, notes, selected.id)}
            edit={(research) =>
              go('', { ...fresh(selected, folderOf(selected, db)), mode: research ? 'research' : 'assist' })
            }
          />
        ) : (
          <Editor
            key={epoch}
            db={db}
            draft={draft}
            setDraft={setDraft}
            save={save}
            toast={toast}
            setup={setup}
            settings={() => show('settings')}
            editing={editing}
            edit={edit}
            cancel={() => go(draft.original?.id || '', fresh(), true)}
          />
        )}
      </main>
      {(panel === 'settings' || panel === 'rules' || panel === 'backup') && (
        <Settings
          db={db}
          refresh={pull}
          initial={panel}
          close={close}
          load={load}
          change={change}
          toast={toast}
          logout={async () => {
            if (dirty && !confirm('退出将放弃当前草稿，确认退出？')) return
            await api('logout', {})
            window.location.reload()
          }}
        />
      )}
      {panel === 'connect' && (
        <Connect
          canSave={db.settings.canSave}
          close={close}
          start={(ai, s) => {
            if (s) load({ ...db, settings: s })
            close()
            retry.current?.(ai)
          }}
        />
      )}
      {panel === 'ask' && <Ask db={db} open={open} close={close} settings={() => show('settings')} />}
      {panel === 'daily' && daily && (
        <Suspense fallback={null}>
          <Daily
            db={db}
            config={daily}
            close={close}
            load={load}
            open={open}
            settings={() => show('settings')}
            adopt={(next) => go('', next)}
          />
        </Suspense>
      )}
      {panel === 'folder' && (
        <FolderDialog
          item={folder}
          close={close}
          submit={async (action, name) => {
            await change(action, { id: folder?.id, name })
            close()
            query('')
            fold([])
          }}
        />
      )}
      {panel === 'review' && (
        <Review
          db={db}
          close={close}
          done={async () => {
            await change('reviewed')
            close()
          }}
          open={open}
          act={act}
          combine={combine}
          research={(n) => go('', { ...fresh(n, folderOf(n, db)), mode: 'research' })}
        />
      )}
      {panel === 'history' && selected && (
        <Versions
          n={selected}
          close={close}
          restore={(v) => go('', { ...fresh(v, folderOf(v, db)), original: selected })}
        />
      )}
      {panel === 'share' && selected && <Share n={selected} close={close} toast={toast} />}
      {request && <Grant key={request.id} request={request} db={db} load={load} />}
      {panel === 'trash' && (
        <Modal label="回收站" close={close}>
          <ModalHeader close={close}>回收站</ModalHeader>
          <div className="body">
            {!db.notes.some((n) => n.deleted) && <p className="hint">回收站是空的</p>}
            {db.notes
              .filter((n) => n.deleted)
              .map((n) => (
                <div className="result" key={n.id}>
                  <span>
                    {n.title}
                    <small>{formatDate(n.deleted)}</small>
                  </span>
                  <button className="icon" title="恢复笔记" onClick={() => act('restore', n)}>
                    <ArchiveRestore />
                  </button>
                  <button className="icon danger" title="彻底删除" onClick={() => act('purge', n)}>
                    <Trash2 />
                  </button>
                </div>
              ))}
          </div>
        </Modal>
      )}
      {tip && (
        <div role="status" className="toast">
          {tip}
        </div>
      )}
      {locked && (
        <Modal label="登录" size="lock" close={() => {}}>
          {login}
        </Modal>
      )}
    </div>
  )
}
function Login({ done }: { done: (data: Library) => void }) {
  const [value, set] = useState(''),
    [err, error] = useState('')
  return (
    <div className="splash">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            done(await api('login', { password: value }))
          } catch (ex) {
            error(message(ex))
          }
        }}
      >
        <Brand />
        <input
          type="password"
          required
          placeholder="工作区密码"
          value={value}
          onChange={(e) => set(e.target.value)}
        />
        {err && <p role="alert">{err}</p>}
        <button className="primary">打开笔记库</button>
      </form>
    </div>
  )
}
function FolderDialog({
  item,
  close,
  submit,
}: {
  item?: Folder
  close: () => void
  submit: (action: string, name: string) => Promise<void>
}) {
  const [value, set] = useState(item?.name || ''),
    [err, error] = useState('')
  async function run(remove = false) {
    if (remove && !confirm('删除这个空目录？')) return
    try {
      await submit(remove ? 'deleteFolder' : item ? 'renameFolder' : 'addFolder', value)
    } catch (e) {
      error(message(e))
    }
  }
  return (
    <Modal label="管理目录" close={close}>
      <ModalHeader close={close}>{item ? '管理目录' : '新建目录'}</ModalHeader>
      <div className="body">
        <input
          data-focus
          placeholder="目录名称"
          maxLength={65}
          value={value}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void run()
          }}
        />
        <small>最多两级，使用 / 分隔。管理操作仅作用于选中的目录。</small>
        {err && <p role="alert">{err}</p>}
      </div>
      <footer>
        {item && (
          <button className="danger" onClick={() => run(true)}>
            删除目录
          </button>
        )}
        <span className="grow" />
        <button className="primary" disabled={!value.trim()} onClick={() => run()}>
          确认
        </button>
      </footer>
    </Modal>
  )
}
createRoot(document.getElementById('root')!).render(
  <EngineProvider>
    <App />
  </EngineProvider>,
)
