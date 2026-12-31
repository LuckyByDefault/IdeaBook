import { useState } from 'react'
import { Clock3, Database, Download, KeyRound, Settings2, Sparkles } from 'lucide-react'
import { api, message, type Library, type Settings as Config, type Prefs } from './model'
import { exportAll } from './Share'
import { Modal, ModalHeader } from './Controls'
import { Connections, useEngine } from './Models'
import { AccessSettings } from './Agents'
export function Connect({
  close,
  start,
  canSave,
}: {
  close: () => void
  start: (ai: boolean, s?: Config) => void
  canSave: boolean
}) {
  const [persist, remember] = useState(false)
  const [key, set] = useState(''),
    [err, error] = useState('')
  return (
    <Modal label="选择整理方式" close={close}>
      <ModalHeader close={close}>
        <Sparkles />
        选择整理方式
      </ModalHeader>
      <div className="body stack">
        <b>使用 DeepSeek Flash</b>
        <input
          type="password"
          autoComplete="off"
          data-focus
          aria-label="DeepSeek API Key"
          value={key}
          onChange={(e) => set(e.target.value)}
          placeholder="粘贴 DeepSeek API Key"
        />
        {canSave && (
          <label>
            <input type="checkbox" checked={persist} onChange={(e) => remember(e.target.checked)} />
            在本机长期保存（Windows 凭据管理器）
          </label>
        )}
        <p>
          默认仅保留在当前会话中。请求可能产生费用。
          <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noreferrer">
            获取密钥 ↗
          </a>
        </p>
        <hr />
        <b>本地规则</b>
        <p>根据文字提取标题、分组待办并保留附件。无法理解图片、进行推理或联网检索。</p>
        {err && <p role="alert">{err}</p>}
      </div>
      <footer>
        <button className="secondary" onClick={() => start(false)}>
          使用本地规则
        </button>
        <button
          className="primary"
          disabled={!key.trim()}
          onClick={async () => {
            try {
              start(true, await api('settings', { model: 'deepseek-flash', key: key.trim(), persist }))
            } catch (e) {
              error(message(e))
            }
          }}
        >
          连接 DeepSeek
        </button>
      </footer>
    </Modal>
  )
}
const tabs = { settings: '模型', access: '本地授权', rules: '整理规范', reminder: '提醒', backup: '数据' }
export function Settings({
  db,
  refresh,
  initial,
  close,
  load,
  change,
  toast,
  logout,
}: {
  db: Library
  refresh: () => Promise<void>
  initial: 'settings' | 'rules' | 'backup'
  close: () => void
  load: (db: Library) => void
  change: (action: string, data: object) => Promise<unknown>
  toast: (m: string) => void
  logout: () => Promise<void>
}) {
  const [tab, go] = useState<keyof typeof tabs>(initial)
  const routing = useEngine(db.settings)
  const [connection, configure] = useState(routing.engine)
  const [kimiKey, enterKimi] = useState(''),
    [kimiModel, chooseKimi] = useState(db.settings.kimiModel || 'kimi-k3.2-flash')
  const [kimiPersist, rememberKimi] = useState(false),
    [kimiClear, eraseKimi] = useState(false)
  const [persist, remember] = useState(false)
  const [key, set] = useState(''),
    [model, choose] = useState(db.settings.model),
    [clear, erase] = useState(false)
  const [p, setPrefs] = useState(db.prefs),
    [err, error] = useState(''),
    [waiting, busy] = useState(false)
  const patch = (values: Partial<Prefs>) => setPrefs({ ...p, ...values })
  async function run(fn: () => Promise<void>) {
    busy(true)
    error('')
    try {
      await fn()
    } catch (e) {
      error(message(e))
    } finally {
      busy(false)
    }
  }
  async function apply() {
    if (s.local && (kimiKey.trim() || kimiModel !== s.kimiModel || kimiClear || kimiPersist)) {
      const settings = await api<Config>('kimi', {
        model: kimiModel,
        key: kimiClear ? '' : kimiKey.trim() || undefined,
        persist: kimiClear ? !s.kimiSession && s.kimiSaved : kimiPersist,
      })
      load({ ...db, settings })
    }
    if (clear || key.trim() || persist || model !== db.settings.model) {
      const settings = await api<Config>('settings', {
        model,
        key: clear ? '' : key.trim() || undefined,
        persist: clear ? !s.session && s.savedKey : persist,
      })
      load({ ...db, settings })
    }
    await change('preferences', p)
    close()
    toast('设置已保存')
  }
  const s = db.settings
  return (
    <Modal label="设置" close={close} size="wide">
      <ModalHeader close={close}>
        <Settings2 />
        设置
      </ModalHeader>
      <div className="tabs">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((t) => (
          <button className={tab === t ? 'active' : ''} key={t} onClick={() => go(t)}>
            {tabs[t]}
          </button>
        ))}
      </div>
      <div className="body stack">
        {tab === 'access' && <AccessSettings db={db} load={load} />}
        {tab === 'settings' && (
          <>
            {s.local && <Connections s={s} refresh={refresh} engine={connection} configure={configure} />}
            {s.local && connection === 'kimi' && (
              <>
                <h3>
                  <KeyRound />
                  Kimi API Key{' '}
                  <a href="https://platform.moonshot.cn/console/api-keys" target="_blank" rel="noreferrer">
                    获取密钥 ↗
                  </a>
                </h3>
                <input
                  type="password"
                  autoComplete="off"
                  aria-label="Kimi API Key"
                  value={kimiKey}
                  placeholder={
                    s.kimiConfigured && !kimiClear ? '已配置，输入新密钥可替换' : '粘贴月之暗面开放平台密钥'
                  }
                  onChange={(e) => {
                    enterKimi(e.target.value)
                    eraseKimi(false)
                  }}
                />
                <label>
                  使用模型
                  <select aria-label="Kimi 模型" value={kimiModel} onChange={(e) => chooseKimi(e.target.value)}>
                    <option value="kimi-k3.2-flash">Kimi K3.2 Flash</option>
                    <option value="kimi-k3.1-pro">Kimi K3.1 Pro</option>
                    <option value="kimi-k2.5">Kimi K2.5</option>
                  </select>
                </label>
                {s.kimiCanSave && !kimiClear && (
                  <label>
                    <input
                      type="checkbox"
                      checked={kimiPersist}
                      disabled={!s.kimiSession && !kimiKey.trim()}
                      onChange={(e) => rememberKimi(e.target.checked)}
                    />
                    在本机长期保存 Kimi 密钥（Windows 凭据管理器）
                  </label>
                )}
                {(s.kimiSaved || s.kimiSession) && (
                  <button
                    className="link"
                    onClick={() => {
                      eraseKimi(!kimiClear)
                      enterKimi('')
                      rememberKimi(false)
                    }}
                  >
                    {kimiClear ? '撤销移除' : s.kimiSession ? '移除 Kimi 会话密钥' : '移除 Kimi 本机密钥'}
                  </button>
                )}
                <small>
                  {s.kimiSession
                    ? '正在使用会话密钥。'
                    : s.kimiSaved
                      ? '正在使用本机保存的密钥。'
                      : s.kimiConfigured
                        ? '正在使用环境变量密钥。'
                        : ''}
                  默认仅保留在当前会话中，模型与检索可能按量计费。
                </small>
              </>
            )}
            {connection === 'deepseek' && (
              <>
                <h3>
                  <KeyRound />
                  DeepSeek API Key
                  <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noreferrer">
                    获取密钥 ↗
                  </a>
                </h3>
                <input
                  type="password"
                  aria-label="DeepSeek API Key"
                  autoComplete="off"
                  value={key}
                  onChange={(e) => {
                    set(e.target.value)
                    erase(false)
                  }}
                  placeholder={s.configured && !clear ? '已配置，输入新密钥可替换' : 'sk-…'}
                />
                {s.canSave && !clear && (
                  <label>
                    <input
                      type="checkbox"
                      disabled={!s.session && !key.trim()}
                      checked={persist}
                      onChange={(e) => remember(e.target.checked)}
                    />
                    在本机长期保存{!key && s.session ? '当前会话密钥' : '新密钥'}（Windows 凭据管理器）
                  </label>
                )}
                {s.vaultError && <small>本机凭据管理器暂不可用。</small>}
                {(s.session || s.savedKey) && (
                  <button
                    className="link"
                    onClick={() => {
                      erase(!clear)
                      set('')
                    }}
                  >
                    {clear ? '撤销移除' : s.session ? '移除会话密钥' : '移除本机保存的密钥'}
                  </button>
                )}
                <p>
                  {s.session
                    ? '当前为会话密钥。'
                    : s.savedKey
                      ? '已保存在 Windows 凭据管理器。'
                      : s.envKey
                        ? '正在使用 .env 配置。'
                        : '尚未配置 DeepSeek。'}
                  默认仅当前会话有效，最长七天。密钥优先级为会话、本机长期保存、.env。DeepSeek 按量计费。
                </p>
                <label>
                  文字整理模型
                  <select value={model} onChange={(e) => choose(e.target.value)}>
                    <option value="deepseek-flash">DeepSeek Flash</option>
                    <option value="deepseek-v4-pro">DeepSeek V4 Pro</option>
                  </select>
                </label>
                <small>含图草稿自动使用支持图片识别的 Flash。</small>
              </>
            )}
            {s.locked && (
              <button className="link" onClick={() => run(logout)}>
                退出登录
              </button>
            )}
          </>
        )}
        {tab === 'rules' && (
          <>
            <h3>
              AI 整理规范
              <button className="link" onClick={() => patch({ rules: db.defaultRules })}>
                恢复默认
              </button>
            </h3>
            <textarea
              aria-label="整理规范"
              rows={10}
              maxLength={12000}
              value={p.rules}
              onChange={(e) => patch({ rules: e.target.value })}
            />
            <h3>个人偏好</h3>
            <textarea
              rows={3}
              value={p.memory}
              maxLength={4000}
              placeholder="想让 AI 记住的背景、常用术语、偏好的表达方式…"
              onChange={(e) => patch({ memory: e.target.value })}
            />
            <small>偏好会随 AI 整理和知识库问答一起发送，随时可以清空。仅修改规则不会重写已有笔记。</small>
          </>
        )}
        {tab === 'reminder' && (
          <>
            <h3>
              <Clock3 />
              回顾时间
            </h3>
            <label>
              <input
                type="checkbox"
                checked={p.enabled}
                onChange={(e) => patch({ enabled: e.target.checked })}
              />
              定期提醒
            </label>
            <label>
              每周
              <select
                disabled={!p.enabled}
                value={p.weekday}
                onChange={(e) => patch({ weekday: +e.target.value })}
              >
                {Array.from('日一二三四五六').map((n, i) => (
                  <option value={i} key={n}>
                    周{n}
                  </option>
                ))}
              </select>
              <input
                type="time"
                disabled={!p.enabled}
                value={p.time}
                onChange={(e) => patch({ time: e.target.value })}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={p.monthly}
                disabled={!p.enabled}
                onChange={(e) => patch({ monthly: e.target.checked })}
              />
              每月额外回顾
              <select
                disabled={!p.enabled || !p.monthly}
                value={p.day}
                onChange={(e) => patch({ day: +e.target.value })}
              >
                {Array.from({ length: 28 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1} 日
                  </option>
                ))}
              </select>
            </label>
            <p>
              按浏览器所在时区提醒。网页关闭期间错过的提醒，下次打开时补发。不会自动删除、修改笔记或调用 AI。
            </p>
            {typeof Notification !== 'undefined' && (
              <button
                className="secondary"
                onClick={async () =>
                  error(
                    (await Notification.requestPermission()) === 'granted'
                      ? '已允许浏览器通知。'
                      : '未获得权限，仍会显示页内提醒。',
                  )
                }
              >
                启用浏览器通知
              </button>
            )}
          </>
        )}
        {tab === 'backup' && (
          <>
            {s.local && (
              <>
                <h3>联网控制</h3>
                <label>
                  <input
                    type="checkbox"
                    checked={!!s.offline}
                    disabled={waiting}
                    onChange={(e) => {
                      const enabled = e.target.checked
                      void run(async () => {
                        load(await api<Library>('offline', { enabled }))
                        toast(enabled ? '仅使用本机资料' : '已允许联网')
                      })
                    }}
                  />
                  仅使用本机资料（立即生效）
                </label>
                <small>
                  暂停在线 AI、每日灵感、GitHub
                  同步、网页提取、网盘备份和更新检查。仍可搜索笔记和仓库。已发出的请求无法撤回。重新允许联网后，已开启的定时任务会恢复。
                </small>
                <small>
                  GitHub 本机副本 · {s.catalog?.count || 0} 个仓库，{s.catalog?.files || 0}{' '}
                  份文件。与笔记分开保存，不随笔记备份。已加入笔记的内容会随笔记备份。
                </small>
                <hr />
              </>
            )}
            {window.ideaDesktop?.version && (
              <>
                <div className="line flex-wrap">
                  <strong>IdeaBook {window.ideaDesktop.version}</strong>
                  <button
                    type="button"
                    className="secondary"
                    disabled={waiting}
                    onClick={() => run(() => window.ideaDesktop!.checkUpdates())}
                  >
                    {waiting ? '请稍候…' : '检查更新'}
                  </button>
                </div>
                <p>从 GitHub 检查版本。安装前会备份笔记，未经确认不会安装。</p>
                <hr />
              </>
            )}
            <h3>
              <Database />
              {s.remote ? '个人服务器' : '本机数据库'}
            </h3>
            <p>笔记、图片、设置和最近 30 个版本集中保存在 SQLite 中。备份含回收站和个人偏好，请妥善保管。</p>
            <div className="line flex-wrap">
              <a href="/api/backup" download className="secondary">
                <Download />
                下载完整备份
              </a>
              <button
                className="secondary"
                disabled={waiting}
                onClick={() =>
                  run(async () => {
                    await exportAll(db)
                  })
                }
              >
                导出全部笔记 ZIP
              </button>
            </div>
            <hr />
            <h3>坚果云 WebDAV</h3>
            <p>
              启用后，服务运行期间每日上传完整的未加密数据库快照，按星期轮换 7
              份。请留意网盘流量和个人资料隐私。
            </p>
            {s.canBackup ? (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={p.backup}
                    onChange={(e) => patch({ backup: e.target.checked })}
                  />
                  每日备份
                </label>
                <small>
                  {db.prefs.backupAt
                    ? new Date(db.prefs.backupAt).toLocaleString('zh-CN') + ' 上次成功'
                    : '暂无成功记录'}
                </small>
                <button
                  className="secondary"
                  disabled={waiting}
                  onClick={() =>
                    run(async () => {
                      load(await api('upload', {}))
                    })
                  }
                >
                  立即上传到坚果云
                </button>
              </>
            ) : (
              <small>
                未连接。可在 .env 配置 NUTSTORE_EMAIL 和 NUTSTORE_PASSWORD（应用密码），重启服务后启用。
              </small>
            )}
          </>
        )}
        {err && <p role="alert">{err}</p>}
      </div>
      {tab === 'access' ? (
        <footer>
          <button className="secondary" onClick={close}>
            完成
          </button>
        </footer>
      ) : (
        <footer>
          <button onClick={close}>取消</button>
          <button disabled={waiting} className="primary" onClick={() => run(apply)}>
            {waiting ? '处理中…' : '保存设置'}
          </button>
        </footer>
      )}
    </Modal>
  )
}
