import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ProxyAgent } from 'undici'

const origins = ['https://auth.openai.com', 'https://api.openai.com']

// Ask Windows for the effective routes, including its per-site exceptions.
// Only public origins enter the subprocess. No callback URL, token or user content.
async function windowsRoutes(sites = origins) {
  const { stdout } = await promisify(execFile)(
    join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `
      $ErrorActionPreference = 'Stop'
      $proxy = [System.Net.WebRequest]::GetSystemWebProxy()
      foreach ($dest in @('${sites.join("','")}')) {
        $route = $proxy.GetProxy([uri]$dest)
        if ($route -and $route.IsLoopback) { $route.AbsoluteUri } else { '-' }
      }
    `,
    ],
    { windowsHide: true, timeout: 8000 },
  )
  return stdout.trim().split(/\r?\n/)
}

function localProxy(address) {
  if (!URL.canParse(address)) return
  const u = new URL(address)
  if (
    ['http:', 'https:'].includes(u.protocol) &&
    ['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname) &&
    !u.username &&
    !u.password &&
    u.pathname === '/' &&
    !u.search &&
    !u.hash
  )
    return u.origin
}

// Only the child process receives these variables, never the host or the user's CLI configuration.
async function proxyEnvironment(origin) {
  if (process.platform !== 'win32') return {}
  const [site] = await windowsRoutes([origin])
  const proxy = localProxy(site)
  return proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: '127.0.0.1,localhost,::1' } : {}
}

export const codexProxy = () => proxyEnvironment('https://chatgpt.com')
export const githubProxy = () => proxyEnvironment('https://api.github.com')

// Per-request dispatchers keep the notebook, backups and other AI providers separate.
export function chatgptTransport({
  request = fetch,
  routes = windowsRoutes,
  agent = (url) => new ProxyAgent(url),
  system = process.platform === 'win32' &&
    process.env.NODE_USE_ENV_PROXY !== '1' &&
    !process.execArgv.includes('--use-env-proxy'),
} = {}) {
  let expires = 0,
    resolving
  const agents = new Map()
  async function refresh() {
    const list = await routes()
    if (list.length !== origins.length) throw Error('Windows proxy configuration unavailable')
    for (const [index, origin] of origins.entries()) {
      const proxy = localProxy(list[index])
      const previous = agents.get(origin)
      if (previous?.proxy === proxy) continue
      if (previous) void previous.dispatcher.close().catch(() => {})
      if (proxy) agents.set(origin, { proxy, dispatcher: agent(proxy) })
      else agents.delete(origin)
    }
    expires = Date.now() + 60000
  }
  async function send(url, options) {
    const origin = new URL(url).origin
    if (!origins.includes(origin)) throw Error('Unexpected ChatGPT origin')
    if (system && Date.now() >= expires) {
      resolving ??= refresh().finally(() => {
        resolving = undefined
      })
      await resolving
    }
    const route = agents.get(origin)
    return request(url, route ? { ...options, dispatcher: route.dispatcher } : options)
  }
  send.reset = () => {
    expires = 0
  }
  send.close = () => {
    for (const { dispatcher } of agents.values()) void dispatcher.close().catch(() => {})
    agents.clear()
    expires = 0
  }
  return send
}
