import { createContext, useContext, useState, type ReactNode } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { createPortal } from 'react-dom'
import { api, message, labels, type Engine, type Settings } from './model'
import { Modal, ModalHeader } from './Controls'

const steps = {
  vision: '图片和 PDF 配图',
  search: '研究助手检索',
  write: '整理和合并',
  revise: '追问后修订',
  ask: '知识库问答',
  article: '普通网页提取',
}
type Step = keyof typeof steps
type Overrides = Partial<Record<Step, Engine | 'skip'>>
type Plan = { base: Engine; overrides: Overrides }
const isEngine = (s: unknown): s is Engine => typeof s === 'string' && Object.hasOwn(labels, s)
function initialPlan(): Plan {
  const last = localStorage.getItem('ideabook-engine')
  const base = isEngine(last) ? last : 'deepseek'
  const overrides: Overrides = {}
  try {
    const values = JSON.parse(localStorage.getItem('ideabook-steps') || '{}')
    for (const key of Object.keys(steps) as Step[]) {
      const v = values?.[key]
      if (isEngine(v) || (key === 'vision' && v === 'skip')) overrides[key] = v
    }
  } catch {}
  return { base, overrides }
}
const Engines = createContext<{
  plan: Plan
  apply: (plan: Plan) => void
  slug: string
  choose: (v: string) => void
}>({ plan: { base: 'deepseek', overrides: {} }, apply: () => {}, slug: '', choose: () => {} })
export function EngineProvider({ children }: { children: ReactNode }) {
  const [plan, set] = useState(initialPlan)
  const [slug, choose] = useState('')
  function apply(next: Plan) {
    set(next)
    localStorage.setItem('ideabook-engine', next.base)
    localStorage.setItem('ideabook-steps', JSON.stringify(next.overrides))
  }
  return <Engines.Provider value={{ plan, apply, slug, choose }}>{children}</Engines.Provider>
}
export function ready(s: Settings, id: Engine) {
  if (s.offline) return false
  switch (id) {
    case 'deepseek':
      return s.configured
    case 'codex':
      return s.codex
    case 'chatgpt':
      return !!s.chatgpt?.length
    case 'kimi':
      return !!s.kimiConfigured
    case 'kimicode':
      return !!s.kimiCode
  }
}
export function EngineOptions({ s, only }: { s: Settings; only?: Engine[] }) {
  return (
    <>
      {(only || (Object.keys(labels) as Engine[])).map((id) => (
        <option key={id} value={id}>
          {labels[id]}
          {!ready(s, id) ? ' · 未连接' : ''}
        </option>
      ))}
    </>
  )
}
export function useEngine(s: Settings, step: Step = 'write') {
  const { plan, apply, slug, choose } = useContext(Engines)
  const base = s.local ? plan.base : 'deepseek'
  const overrides = s.local ? plan.overrides : {}
  const pick = (key: Step) => {
    const current = overrides[key]
    return isEngine(current) ? current : base
  }
  const engine = pick(step)
  const model = s.chatgpt?.find((x) => x.id === slug) ?? s.chatgpt?.[0]
  return {
    engine,
    ready: ready(s, engine),
    label: labels[engine],
    model,
    choose,
    base,
    overrides,
    pick,
    apply,
    params: { engine, gptModel: model?.id },
  }
}
export function Picker({
  s,
  ask = false,
  disabled = false,
}: {
  s: Settings
  ask?: boolean
  disabled?: boolean
}) {
  const { base, overrides, apply, pick } = useEngine(s)
  const [draft, edit] = useState<Plan>()
  const custom = Object.keys(overrides).length > 0
  if (!s.local) return null
  if (ask)
    return (
      <select
        className="engine"
        aria-label="问答模型"
        value={pick('ask')}
        disabled={disabled}
        onChange={(e) => apply({ base, overrides: { ...overrides, ask: e.target.value as Engine } })}
      >
        <EngineOptions s={s} />
      </select>
    )
  return (
    <div className="plan-picker">
      <select
        className="engine"
        title="统一选择所有步骤的服务"
        aria-label="整理引擎"
        disabled={disabled}
        value={custom ? 'custom' : base}
        onChange={(e) => {
          const v = e.target.value
          if (isEngine(v)) apply({ base: v, overrides: {} })
        }}
      >
        {custom && <option value="custom">分步搭配</option>}
        {Object.entries(labels).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <button
        className="plan-edit"
        title="分步选择模型"
        aria-label="分步选择模型"
        disabled={disabled}
        onClick={() => edit({ base, overrides })}
      >
        <SlidersHorizontal />
        分步
      </button>
      {draft &&
        createPortal(
          <Modal label="分步选择模型" close={() => edit(undefined)} size="wide">
            <ModalHeader close={() => edit(undefined)}>分步选择模型</ModalHeader>
            <div className="body stack plan-form">
              <label>
                默认服务
                <select
                  aria-label="默认服务"
                  value={draft.base}
                  onChange={(e) => edit({ ...draft, base: e.target.value as Engine })}
                >
                  <EngineOptions s={s} />
                </select>
              </label>
              <hr />
              {(Object.keys(steps) as Step[]).map((key) => {
                const only: Engine[] | undefined =
                  key === 'article'
                    ? ['deepseek', 'kimi']
                    : key === 'vision'
                      ? ['deepseek', 'chatgpt', 'codex', 'kimi']
                      : undefined
                const supported = !only || only.includes(draft.base)
                return (
                  <label key={key}>
                    {steps[key]}
                    <select
                      aria-label={steps[key]}
                      value={draft.overrides[key] || ''}
                      onChange={(e) => {
                        const next = { ...draft.overrides }
                        if (e.target.value) next[key] = e.target.value as Engine | 'skip'
                        else delete next[key]
                        edit({ ...draft, overrides: next })
                      }}
                    >
                      <option value="">{supported ? '跟随 ' + labels[draft.base] : '使用时另选'}</option>
                      {key === 'vision' && <option value="skip">仅用文字，保留原图</option>}
                      <EngineOptions s={s} only={only} />
                    </select>
                  </label>
                )
              })}
              <small>
                只调用本次需要的步骤。分开读图时，图片交给读图服务，解读文字交给整理服务。Kimi Code CLI
                会保存自己的会话，仅支持文字和检索。
              </small>
              <small>
                PDF 文字和公众号由本机提取。音轨转写需单独勾选 DeepSeek。每日灵感在推送设置里单独选择。
              </small>
            </div>
            <footer>
              <button className="link" onClick={() => edit({ ...draft, overrides: {} })}>
                全部跟随默认
              </button>
              <span className="grow" />
              <button onClick={() => edit(undefined)}>取消</button>
              <button
                className="primary"
                onClick={() => {
                  apply(draft)
                  edit(undefined)
                }}
              >
                应用方案
              </button>
            </footer>
          </Modal>,
          document.body,
        )}
    </div>
  )
}
export function Connections({
  s,
  refresh,
  engine,
  configure,
}: {
  s: Settings
  refresh: () => Promise<void>
  engine: Engine
  configure: (value: Engine) => void
}) {
  const { choose, model } = useEngine(s)
  const [info, show] = useState('')
  const [network, report] = useState('')
  const [waiting, busy] = useState(false)
  async function check() {
    busy(true)
    report('正在检查身份服务和模型接口…')
    try {
      await api('chatgpt/check', {})
      report('身份服务和模型接口可达。检测未使用账号或笔记，套餐权限需在授权后确认。')
    } catch (e) {
      report(message(e))
    } finally {
      busy(false)
    }
  }
  async function connect() {
    busy(true)
    report('')
    const tab = window.ideaDesktop ? null : window.open('about:blank', '_blank')
    try {
      if (!tab && !window.ideaDesktop) throw Error('请允许本机网页打开登录窗口。')
      if (tab) tab.opener = null
      const { url } = await api<{ url: string }>('chatgpt/start', {})
      if (tab) tab.location.replace(url)
      else if (!(await window.ideaDesktop?.authorize(url))) throw Error('请检查系统默认浏览器。')
      await refresh()
      show('请在新窗口完成官方授权，随后返回此页。')
    } catch (e) {
      tab?.close()
      show(message(e))
    } finally {
      busy(false)
    }
  }
  async function disconnect() {
    busy(true)
    try {
      const result = await api<{ revoked: boolean }>('chatgpt/disconnect', {})
      await refresh()
      show(result.revoked ? '已断开。' : '本地连接已清除。远端撤销未确认，请在 ChatGPT 设置中核对。')
    } catch (e) {
      show(message(e))
    } finally {
      busy(false)
    }
  }
  return (
    <>
      <h3>
        配置连接
        <select
          className="engine"
          aria-label="配置连接"
          value={engine}
          onChange={(e) => configure(e.target.value as Engine)}
        >
          <EngineOptions s={s} />
        </select>
      </h3>
      {engine === 'kimicode' && (
        <p>
          {s.kimiCode
            ? '检测到本机 Kimi Code CLI。使用其默认模型。尚未登录时，请在终端运行 kimi login。'
            : '未找到 Kimi Code CLI，请安装新版官方 CLI 并运行 kimi login，随后重启 IdeaBook。'}{' '}
          仅允许检索步骤使用 WebSearch，CLI 可能在本机保存会话。请核对 CLI 配置和用量。
        </p>
      )}
      {engine === 'kimi' && <p>Kimi 使用月之暗面开放平台密钥，可在下方配置。与 Kimi Code 的登录分别管理。</p>}
      {engine === 'codex' && (
        <p>
          {s.codex
            ? '检测到本机 Codex。使用当前 CLI 登录，临时只读任务会把本次输入发送给模型，消耗对应额度。'
            : '没有找到 Codex。请安装并登录后重启服务，也可在 .env 中指定 CODEX_BIN。'}
        </p>
      )}
      {engine === 'chatgpt' && (
        <>
          <p>
            用 ChatGPT 套餐整理笔记。仅本机服务会话保留登录，重启后需重连。不会向 ChatGPT 网页提供笔记库入口。
          </p>
          {model ? (
            <>
              <label>
                使用 ChatGPT 套餐
                <select value={model.id} onChange={(e) => choose(e.target.value)}>
                  {s.chatgpt.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="line">
                <a href="https://chatgpt.com/#settings/Usage" rel="noreferrer" target="_blank">
                  管理用量 ↗
                </a>
                <span className="grow" />
                <button className="secondary" onClick={disconnect} disabled={waiting}>
                  断开 ChatGPT
                </button>
              </div>
            </>
          ) : (
            <div className="line">
              <button className="secondary" disabled={waiting} onClick={connect}>
                使用 ChatGPT 继续
              </button>
              <button className="link" disabled={waiting} onClick={check}>
                检测连接
              </button>
            </div>
          )}
          {!model && s.chatgptError && <small role="alert">上次授权未完成。{s.chatgptError}</small>}
          {!model && !s.chatgptError && info && <small>{info}</small>}
          {!model && network && <small role="status">{network}</small>}
        </>
      )}
      <small>在输入框选择统一服务或点「分步」自由搭配。这里切换连接不会更改你的方案。</small>
      <hr />
    </>
  )
}
