import { createContext, useContext, useState, type ReactNode } from 'react'
import { api, message, type Settings } from './model'

type Engine = 'deepseek' | 'codex' | 'chatgpt'
const labels = { deepseek: 'DeepSeek', codex: 'Codex', chatgpt: 'ChatGPT' }
const Engines = createContext<{
  engine: Engine
  select: (e: Engine) => void
  slug: string
  choose: (v: string) => void
}>({
  engine: 'deepseek',
  slug: '',
  select: () => {},
  choose: () => {},
})
export function EngineProvider({ children }: { children: ReactNode }) {
  const last = localStorage.getItem('ideabook-engine')
  const [engine, set] = useState<Engine>(last === 'codex' || last === 'chatgpt' ? last : 'deepseek')
  const [slug, choose] = useState('')
  return (
    <Engines.Provider
      value={{
        engine,
        slug,
        choose,
        select: (value) => {
          set(value)
          localStorage.setItem('ideabook-engine', value)
        },
      }}
    >
      {children}
    </Engines.Provider>
  )
}
export function useEngine(s: Settings) {
  const { engine, slug, select, choose } = useContext(Engines)
  const value = s.local ? engine : 'deepseek'
  const model = s.chatgpt?.find((x) => x.id === slug) ?? s.chatgpt?.[0]
  const ready = value === 'deepseek' ? s.configured : value === 'codex' ? s.codex : !!model
  return {
    engine: value,
    ready,
    select,
    choose,
    label: labels[value],
    model,
    params: { engine: value, gptModel: value === 'chatgpt' ? model?.id : undefined },
  }
}
export function Picker({ s }: { s: Settings }) {
  const { engine, select } = useEngine(s)
  if (!s.local) return null
  return (
    <select
      className="engine"
      value={engine}
      aria-label="整理引擎"
      onChange={(e) => select(e.target.value as Engine)}
    >
      {Object.entries(labels).map(([id, name]) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  )
}
export function Connections({ s, refresh }: { s: Settings; refresh: () => Promise<void> }) {
  const { engine, choose, model } = useEngine(s)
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
        当前使用
        <Picker s={s} />
      </h3>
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
      <small>切换立即生效，整理和知识库问答共用此选择。文章提取、联网检索与音轨转写单独使用 DeepSeek。</small>
      <hr />
    </>
  )
}
