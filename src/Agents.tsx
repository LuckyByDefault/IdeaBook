import { useEffect, useState } from 'react'
import { Copy, ShieldCheck } from 'lucide-react'
import { api, folderOf, inLibrary, message, type AgentRequest, type Library, type Note } from './model'
import { Modal, ModalHeader } from './Controls'

type Props = { db: Library; load: (data: Library) => void }
export function AccessSettings({ db, load }: Props) {
  const s = db.settings
  const [pass, set] = useState(''),
    [repeat, confirm] = useState('')
  const [busy, wait] = useState(false),
    [info, show] = useState('')
  const [client, choose] = useState('codex')
  if (!s.local || !s.mcp) return <p>智能体接口仅支持本机正式版。</p>
  const { command, args, env } = s.mcp
  const config =
    client === 'codex'
      ? [
          '[mcp_servers.ideabook]',
          'command = ' + JSON.stringify(command),
          'args = ' + JSON.stringify(args),
          ...(env ? ['env = { ELECTRON_RUN_AS_NODE = "1" }'] : []),
          'tool_timeout_sec = 120',
        ].join('\n')
      : JSON.stringify({ mcpServers: { ideabook: { command, args, env } } }, null, 2)
  async function apply() {
    if (!s.locked && pass !== repeat) return show('两次输入的密码不一致。')
    wait(true)
    try {
      const value = await api<Library>('access', {
        enabled: !s.agentEnabled,
        next: !s.locked ? pass : undefined,
      })
      load(value)
      set('')
      confirm('')
      show(s.agentEnabled ? '已关闭，待处理申请已取消。' : '已启用，可以连接本机智能体。')
    } catch (e) {
      show(message(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <h3>
        <ShieldCheck />
        本地智能体
        <span className="grow" />
        <small>{s.agentEnabled ? '已启用 · 每次询问' : '已关闭'}</small>
      </h3>
      <p>
        只接受本机申请。每次你选择笔记并允许后，申请方才能收到这些笔记的标题和正文。其他应用的功能不受影响。
      </p>
      {!s.locked && (
        <>
          <b>首次启用时保护网页入口</b>
          <small>
            给笔记库设置专用密码，防止其他程序直接读取网页接口。当前浏览器会被记住，日常使用无需审批。换浏览器、清除
            Cookie 或退出后需要密码，请妥善保管。
          </small>
          <input
            type="password"
            autoComplete="new-password"
            value={pass}
            onChange={(e) => set(e.target.value)}
            placeholder="笔记库专用密码，至少 10 个字符"
          />
          <input
            type="password"
            autoComplete="new-password"
            value={repeat}
            onChange={(e) => confirm(e.target.value)}
            placeholder="再次输入专用密码"
          />
        </>
      )}
      <button
        className={s.agentEnabled ? 'secondary danger' : 'primary'}
        disabled={busy || (!s.locked && (!repeat || !pass))}
        onClick={apply}
      >
        {s.agentEnabled ? '关闭本地智能体接口' : '启用本地智能体接口'}
      </button>
      {info && <p role="status">{info}</p>}
      <hr />
      <h3>连接到本机智能体</h3>
      <label>
        配置格式
        <select value={client} onChange={(e) => choose(e.target.value)}>
          <option value="codex">Codex · TOML</option>
          <option value="kimi">Kimi Code / 其他 · JSON</option>
        </select>
      </label>
      <small>
        将 ideabook 这一项合并到{' '}
        {client === 'codex' ? '~/.codex/config.toml' : '~/.kimi-code/mcp.json 或客户端的 MCP 设置'}
        。保留其余工具。仅使用本地 stdio，勿在共享或远程主机注册。
      </small>
      <pre className="source snippet">{config}</pre>
      <button
        className="secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(config)
            show('连接配置已复制。')
          } catch {
            show('请手动选中上面的配置复制。')
          }
        }}
      >
        <Copy />
        复制连接配置
      </button>
      <small>
        此设置只管理 IdeaBook
        提供的接口。请单独限制智能体对数据库目录与浏览器的访问。授权后的内容可能随智能体对话发送到其服务商。
      </small>
    </>
  )
}
export function Grant({ request, db, load }: { request: AgentRequest } & Props) {
  const [checked, pick] = useState<Note[]>([]),
    [search, set] = useState(''),
    [err, error] = useState('')
  const [waiting, wait] = useState(false),
    [now, tick] = useState(Date.now())
  const seconds = Math.ceil((request.expires - now) / 1000)
  useEffect(() => {
    const t = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const available = inLibrary(db)
  const visible = available.filter((n) =>
    [n.title, n.content, folderOf(n, db)].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
  )
  const stale = checked.some((x) => !available.some((n) => n.id === x.id && n.version === x.version))
  async function decide(allow = false) {
    if (waiting) return
    wait(true)
    try {
      const data = await api<Library>('agent/decision', {
        id: request.id,
        allow,
        notes: allow ? checked.map(({ id, version }) => ({ id, version })) : [],
      })
      load(data)
    } catch (e) {
      error(message(e))
      wait(false)
    }
  }
  function toggle(n: Note) {
    pick((old) => (old.some((x) => x.id === n.id) ? old.filter((x) => x.id !== n.id) : [...old, n]))
  }
  return (
    <Modal label="智能体申请读取" close={() => decide()} size="wide">
      <ModalHeader close={() => decide()}>
        <ShieldCheck />
        智能体申请读取
      </ModalHeader>
      <div className="body stack">
        <div className="request-info">
          <b>{request.client}</b>
          <small>客户端自报 · {Math.max(0, seconds)} 秒后失效</small>
          <p>{request.purpose}</p>
          {request.query && <small>请求关键词 · {request.query}</small>}
        </div>
        <p>确认是你刚才发起的请求。只发送本次勾选的标题和正文，接收方可能把内容传给云端模型或保留在对话中。</p>
        <input placeholder="在本机搜索要提供的笔记" value={search} onChange={(e) => set(e.target.value)} />
        <div className="grant-list">
          {visible.map((n) => (
            <label key={n.id}>
              <input type="checkbox" checked={checked.some((x) => x.id === n.id)} onChange={() => toggle(n)} />
              <span>
                {n.title}
                <small>{folderOf(n, db)}</small>
              </span>
            </label>
          ))}
          {!visible.length && <small>没有可选的笔记</small>}
        </div>
        {checked.length > 0 && (
          <section>
            <h3>本次将发送 {checked.length} 篇</h3>
            {checked.map((n) => (
              <div className="line grant-item" key={n.id}>
                <details>
                  <summary>{n.title}</summary>
                  <div className="source">
                    {n.content.replace(/!\[[^\]]*\]\(media-[\w-]+\)/g, '[本机附件已省略]')}
                  </div>
                </details>
                <button className="link" onClick={() => toggle(n)}>
                  移除
                </button>
              </div>
            ))}
          </section>
        )}
        {stale && <p role="alert">选中的笔记已变化，请先移除再重新选择。</p>}
        {err && <p role="alert">{err}</p>}
      </div>
      <footer>
        <button className="secondary" disabled={waiting} onClick={() => decide()}>
          拒绝
        </button>
        <button
          className="primary"
          disabled={waiting || seconds <= 0 || stale || !checked.length || checked.length > 50}
          onClick={() => decide(true)}
        >
          仅允许本次（{checked.length}）
        </button>
      </footer>
    </Modal>
  )
}
