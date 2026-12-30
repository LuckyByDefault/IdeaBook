import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  Clock3,
  FilePenLine,
  FlaskConical,
  Lightbulb,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import { Modal, ModalHeader } from './Controls'
import {
  api,
  fresh,
  message,
  type DailyConfig,
  type DailyIdea,
  type Draft,
  type Library,
  type Note,
  type Settings,
} from './model'

type Props = {
  config: NonNullable<Settings['daily']>
  db: Library
  close: () => void
  settings: () => void
  load: (value: Library) => void
  open: (note: Note) => void
  adopt: (draft: Draft) => void
}

function toDraft(item: DailyIdea) {
  const d = fresh(undefined, '灵感')
  d.title = item.title
  d.content = [
    item.idea,
    '## 思路依据',
    item.rationale,
    '## 验证实验',
    item.experiment,
    '## 可能失效的条件',
    item.risk,
    '## 参考笔记',
    item.sources.map((s) => '[' + s.index + '] ' + s.title).join('\n'),
  ].join('\n\n')
  d.extra.related = item.sources.map((s) => s.id)
  return d
}

export function Daily({ db, config, close, settings, load, open, adopt }: Props) {
  const [date, select] = useState('')
  const [editing, edit] = useState(false)
  const [opts, set] = useState<DailyConfig>(config)
  const [pending, busy] = useState(false)
  const [error, report] = useState('')
  const day = date || config.today
  const item = db.ideas?.find((x) => x.day === day)
  const past = db.ideas?.filter((x) => x.day !== config.today) || []
  const isToday = day === config.today
  const selected = editing ? opts : config
  const engine = selected.engine === 'codex' ? 'Codex' : 'ChatGPT'
  const available = selected.engine === 'codex' ? db.settings.codex : db.settings.chatgpt.length > 0
  const folder = db.folders.find((x) => x.id === selected.folder)?.name
  const hasNotes = db.notes.some(
    (n) => !n.deleted && n.content.trim() && (!selected.folder || n.folder === selected.folder),
  )
  useEffect(() => {
    if (item && !item.seen && !editing) void api('daily', { action: 'read', day: item.day }).catch(() => {})
  }, [item?.day, item?.seen, editing])
  function options() {
    set(config)
    edit(true)
    report('')
  }
  async function action(name: 'generate' | 'configure') {
    busy(true)
    report('')
    try {
      load(
        await api<Library>('daily', {
          action: name,
          ...(name === 'configure'
            ? { enabled: opts.enabled, time: opts.time, engine: opts.engine, folder: opts.folder }
            : {}),
        }),
      )
      edit(false)
      select('')
    } catch (e) {
      report(message(e))
    } finally {
      busy(false)
    }
  }
  return (
    <Modal label="每日灵感" size="wide daily" close={close}>
      <ModalHeader close={close}>
        <Lightbulb />
        每日灵感
      </ModalHeader>
      <div className="body stack">
        {editing ? (
          <>
            <h3>
              <Clock3 />
              推送设置
            </h3>
            <label>
              <input
                type="checkbox"
                checked={opts.enabled}
                onChange={(e) => set({ ...opts, enabled: e.target.checked })}
              />
              每天自动生成一条
            </label>
            <label>
              推送时间
              <span className="grow" />
              <input
                type="time"
                aria-label="灵感推送时间"
                value={opts.time}
                onChange={(e) => set({ ...opts, time: e.target.value })}
              />
            </label>
            <label>
              生成方式
              <span className="grow" />
              <select
                aria-label="灵感模型"
                value={opts.engine}
                onChange={(e) => set({ ...opts, engine: e.target.value as DailyConfig['engine'] })}
              >
                <option value="codex">Codex · 自动选模型</option>
                <option value="chatgpt">ChatGPT · 自动选模型</option>
              </select>
            </label>
            <label>
              取材范围
              <span className="grow" />
              <select
                aria-label="灵感取材范围"
                value={opts.folder}
                onChange={(e) => set({ ...opts, folder: e.target.value })}
              >
                <option value="">全部笔记目录</option>
                {opts.folder && !folder && (
                  <option value={opts.folder} disabled>
                    原目录已移除
                  </option>
                )}
                {db.folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <p>
              按电脑本地时间推送。错过昨晚的推送，启动时会提前生成今天的一条，晚上不重复。退出客户端后暂停，关闭窗口可留在托盘。
            </p>
            <p>
              开启后会把所选范围内最多 3 篇笔记的标题和正文摘录（每篇最多 1,800 字）发送给 {engine}
              ，消耗相应额度。附件、原始记录和回收站不参与。可随时关闭。
            </p>
            <small>
              {selected.engine === 'codex'
                ? '每次查询本机 Codex，选用目录中推荐顺序最靠前的可见 GPT 模型。'
                : '使用本次 ChatGPT 授权返回的第一个可用模型。重启后需要重新连接。'}
              不会自动切换到其他服务。
            </small>
          </>
        ) : (
          <>
            <div className="line daily-tools">
              <select aria-label="灵感日期" value={day} onChange={(e) => select(e.target.value)}>
                <option value={config.today}>今天 · {config.today.slice(5).replace('-', ' / ')}</option>
                {past.map((i) => (
                  <option key={i.day} value={i.day}>
                    {i.day} · {i.title}
                  </option>
                ))}
              </select>
              <span className="grow" />
              <button className="quiet" onClick={options}>
                <SlidersHorizontal />
                推送设置
              </button>
            </div>
            {item ? (
              <article className="idea">
                <section className="idea-lead">
                  <div>
                    <Sparkles />
                    {item.engine === 'codex' ? 'Codex' : 'ChatGPT'} · {item.model}
                  </div>
                  <h2>{item.title}</h2>
                  <p>{item.idea}</p>
                </section>
                <h3>从哪里想到的</h3>
                <p>{item.rationale}</p>
                <div className="idea-sources">
                  {item.sources.map((s) => {
                    const n = db.notes.find((n) => n.id === s.id && !n.deleted)
                    return (
                      <button key={s.id} disabled={!n} onClick={() => n && open(n)}>
                        [{s.index}] {s.title}
                        {n && s.version !== n.version ? '（已更新）' : ''}
                        <ArrowUpRight />
                      </button>
                    )
                  })}
                </div>
                <h3>
                  <FlaskConical />
                  先做一个小实验
                </h3>
                <p>{item.experiment}</p>
                <h3>可能失效的条件</h3>
                <p>{item.risk}</p>
              </article>
            ) : (
              <section className="idea-lead empty-idea">
                <div>
                  <Sparkles />
                  {engine} · {selected.folder ? folder || '原目录已移除' : '全部笔记目录'}
                </div>
                <h2>
                  {config.running || pending
                    ? '正在寻找笔记之间的新联系…'
                    : config.delivered
                      ? '今天已推送，来源笔记已移除'
                      : !hasNotes
                        ? '从一篇笔记开始'
                        : config.enabled
                          ? '每天 ' + config.time + '，一个值得验证的新思路'
                          : '让笔记之间产生新联系'}
                </h2>
                <p>
                  {!hasNotes
                    ? '先在取材范围内保存一篇有正文的笔记。'
                    : '从最多三篇笔记中提炼一条新设想，附上依据、验证方法和风险。灵感单独保留，确认后才写入笔记。'}
                </p>
              </section>
            )}
            {isToday && !item && !config.delivered && (
              <small>生成时将发送标题和正文摘录给 {engine}，可能消耗额度。当日生成后不会重复推送。</small>
            )}
            {config.error && isToday && !item && <p role="alert">{config.error}</p>}
          </>
        )}
        {!available && (editing || !item) && (
          <button className="link" onClick={settings}>
            {engine} 暂不可用，前往模型设置
          </button>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        {editing ? (
          <>
            <button onClick={() => edit(false)}>返回</button>
            <button
              className="primary"
              disabled={pending || !opts.time || (!!opts.folder && !folder)}
              onClick={() => action('configure')}
            >
              保存推送设置
            </button>
          </>
        ) : (
          <>
            <small>{config.enabled ? '每日 ' + config.time : '自动推送已关闭'} · 保留最近 30 条</small>
            <span className="grow" />
            {item ? (
              <button className="primary" onClick={() => adopt(toDraft(item))}>
                <FilePenLine />
                转为笔记草稿
              </button>
            ) : (
              !config.delivered && (
                <button
                  className="primary"
                  disabled={pending || config.running || !available || !hasNotes}
                  onClick={() => action('generate')}
                >
                  {config.running || pending ? '正在构思…' : '生成今日灵感'}
                </button>
              )
            )}
          </>
        )}
      </footer>
    </Modal>
  )
}
