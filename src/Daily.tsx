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
import { ProjectPicker } from './GitHub'
import { EngineOptions, ready } from './Models'
import {
  api,
  labels,
  type Engine,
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
    ...(item.review
      ? [
          '## ' + (item.review.verdict === 'distinct' ? '本次检索未发现相同实现' : '已有做法上的改进'),
          item.review.difference,
          item.review.benefit,
          '## 相关做法对比',
          ...item.review.comparisons.map((c) => c.title + ' · ' + c.detail + '\n\n' + c.url),
        ]
      : []),
    '## 验证实验',
    item.experiment,
    '## 可能失效的条件',
    item.risk,
    '## 参考资料',
    [...item.sources, ...(item.project ? [item.project] : [])]
      .map((s) => '[' + s.index + '] ' + s.title)
      .join('\n'),
  ].join('\n\n')
  d.extra.related = item.sources.map((s) => s.id)
  d.extra.links = [...(item.project ? [item.project] : []), ...(item.review?.comparisons ?? [])].map(
    ({ title, url }) => ({ title, url }),
  )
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
  const engine = labels[selected.engine]
  const judge = selected.judge || selected.engine
  const missing = [selected.engine, ...(selected.web ? [selected.web, judge] : [])].find(
    (id) => !ready(db.settings, id),
  )
  const available = !missing
  const folder = db.folders.find((x) => x.id === selected.folder)?.name
  const hasNotes =
    !!selected.project ||
    db.notes.some((n) => !n.deleted && n.content.trim() && (!selected.folder || n.folder === selected.folder))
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
            ? {
                enabled: opts.enabled,
                time: opts.time,
                engine: opts.engine,
                folder: opts.folder,
                web: opts.web,
                judge: opts.judge,
                learn: opts.learn,
                project: opts.project,
              }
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
              灵感构思
              <span className="grow" />
              <select
                aria-label="灵感模型"
                value={opts.engine}
                onChange={(e) => set({ ...opts, engine: e.target.value as Engine })}
              >
                <EngineOptions s={db.settings} />
              </select>
            </label>
            <button
              className="link"
              onClick={() => set({ ...opts, web: opts.web ? opts.engine : '', judge: '' })}
            >
              已开启的灵感步骤全部使用 {engine}
            </button>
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
            <hr />
            <ProjectPicker value={opts.project || ''} onChange={(project) => set({ ...opts, project })} />
            <hr />
            <label>
              公开网页查重
              <span className="grow" />
              <select
                aria-label="公开网页查重"
                value={opts.web || ''}
                onChange={(e) => set({ ...opts, web: e.target.value as DailyConfig['web'] })}
              >
                <option value="">关闭，仅在本地去重</option>
                <EngineOptions s={db.settings} />
              </select>
            </label>
            {opts.web && (
              <>
                <label>
                  新意对比与评估
                  <span className="grow" />
                  <select
                    aria-label="新意对比与评估"
                    value={opts.judge || ''}
                    onChange={(e) => set({ ...opts, judge: e.target.value as Engine | '' })}
                  >
                    <option value="">跟随 {engine}</option>
                    <EngineOptions s={db.settings} />
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={!!opts.learn}
                    onChange={(e) => set({ ...opts, learn: e.target.checked })}
                  />
                  同时检索 GitHub 上其他人的公开项目和代码
                </label>
                <small>
                  模型提炼的主题词会发给搜索服务{opts.learn ? '和 GitHub' : ''}，可能透露个人兴趣。
                  {labels[judge]} 会收到候选方案、公开资料和所选范围内最近 8 条灵感的摘录。
                </small>
                <small>
                  最多构思 3
                  次，优先新方向，其次是实用改进。每次都会消耗额度。缺少两个不同网站的对比链接时不推送。
                </small>
              </>
            )}
            <p>按本地时间推送。退出后暂停，错过昨晚的推送会在启动时提前生成今天的一条。</p>
            <p>
              {engine} 会收到最多 3 份材料的标题和正文摘录（每份最多 1,800
              字），消耗相应额度。附件、原始记录和回收站不参与。
            </p>
            <small>
              ChatGPT 使用本次授权的第一个可用模型，重启需重连。Codex 自动选模型。Kimi Code 使用 CLI
              默认模型并可能保留会话。不会自动切换服务。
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
                    {labels[item.engine]} · {item.model}
                  </div>
                  <h2>{item.title}</h2>
                  <p>{item.idea}</p>
                </section>
                <h3>从哪里想到的</h3>
                <p>{item.rationale}</p>
                <div className="idea-sources">
                  {item.project && (
                    <a href={item.project.url} target="_blank" rel="noreferrer">
                      [{item.project.index}] {item.project.title} <ArrowUpRight />
                    </a>
                  )}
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
                {item.review ? (
                  <section className="idea-review">
                    <h3>
                      {item.review.verdict === 'distinct' ? '本次检索未发现相同实现' : '基于已有做法的改进'}
                    </h3>
                    <p>{item.review.difference}</p>
                    <h3>对你有什么帮助</h3>
                    <p>{item.review.benefit}</p>
                    <h3>已有做法与对比链接</h3>
                    {item.review.comparisons.map((ref) => (
                      <div className="comparison" key={ref.url}>
                        <a target="_blank" rel="noreferrer" href={ref.url}>
                          {ref.title} <ArrowUpRight />
                        </a>
                        <p>{ref.detail}</p>
                      </div>
                    ))}
                    <small>
                      {item.day} · {labels[item.review.service]} 搜索「
                      {item.review.query}」{item.review.judge && ' · ' + labels[item.review.judge] + ' 评估'}
                      {item.review.unavailable
                        ? ' · GitHub 暂不可用，仅完成网页查重'
                        : item.review.ghQuery && ' · GitHub「' + item.review.ghQuery + '」'}
                      {item.review.partial && '（部分结果）'}。仅代表本次检索范围，不能证明首创。
                    </small>
                  </section>
                ) : (
                  <small>此条灵感未进行公开网页查重。</small>
                )}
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
                    ? config.stage || '正在寻找材料之间的新联系…'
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
                    ? '先保存一篇有正文的笔记，或在推送设置中选择个人公开仓库。'
                    : config.web
                      ? '将检索公开网页，优先提出未见相同实现的新方向，也会考虑实际有用的改进。附来源、差异和验证方法。'
                      : '当前不查公开网页。可在推送设置中开启联网查重或附加 GitHub 仓库。'}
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
            {missing && labels[missing]} 暂不可用，前往模型设置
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
