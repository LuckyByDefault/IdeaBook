import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { githubProxy } from './chatgpt-network.mjs'
import { field, reject } from './storage.mjs'
import { keywords } from './research.mjs'

const fullName = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/
const safeRepo = (s) => typeof s === 'string' && fullName.test(s) && !/\/\.{1,2}$/.test(s)
const page = (name) => 'https://github.com/' + name
const project = (r) => ({
  name: r.full_name,
  url: page(r.full_name),
  summary: String(r.description || '').slice(0, 400),
  language: r.language || '',
  updated: r.pushed_at,
})

// Only fixed GET endpoints. The CLI retains its login. No shell, token export or arbitrary API proxy.
export function githubClient({ run = promisify(execFile), proxy = githubProxy } = {}) {
  let route,
    expires = 0
  async function get(endpoint, signal, match = false) {
    try {
      if (!route || Date.now() > expires) {
        route = await proxy()
        expires = Date.now() + 60000
      }
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([name]) =>
          /^(PATH|PATHEXT|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|SystemRoot|WINDIR|TEMP|TMP|LANG|XDG_CONFIG_HOME|GH_CONFIG_DIR|HTTPS_PROXY|HTTP_PROXY|NO_PROXY)$/i.test(
            name,
          ),
        ),
      )
      const { stdout } = await run(
        process.platform === 'win32' ? 'gh.exe' : 'gh',
        [
          'api',
          '--hostname',
          'github.com',
          '--method',
          'GET',
          '-H',
          match ? 'Accept: application/vnd.github.text-match+json' : 'Accept: application/vnd.github+json',
          endpoint,
        ],
        {
          windowsHide: true,
          signal,
          timeout: 30000,
          maxBuffer: 3 * 1024 * 1024,
          cwd: tmpdir(),
          env: {
            ...env,
            ...route,
            GH_PROMPT_DISABLED: '1',
            GH_NO_UPDATE_NOTIFIER: '1',
            GH_PAGER: 'cat',
          },
        },
      )
      return JSON.parse(stdout)
    } catch {
      reject(502, '无法读取 GitHub，请检查网络、请求额度及 GitHub CLI 登录状态（gh auth login）。')
    }
  }
  async function mine(signal) {
    const { login } = await get('user', signal)
    if (!safeRepo(login + '/check')) reject(502, 'GitHub 账号信息无效。')
    const all = await get(`users/${login}/repos?type=owner&sort=pushed&per_page=100`, signal)
    if (!Array.isArray(all)) reject(502, '无法读取公开仓库。')
    const repos = all
      .filter(
        (r) =>
          r?.private === false &&
          safeRepo(r.full_name) &&
          r.full_name.split('/')[0].toLowerCase() === login.toLowerCase(),
      )
      .map(project)
    return { login, repos }
  }
  async function read(name, signal, own = false) {
    if (!safeRepo(name)) reject(400, '仓库名称无效。')
    if (own) {
      const { repos } = await mine(signal)
      if (!repos.some((r) => r.name === name)) reject(403, '请重新选择当前登录账号的公开仓库。')
    }
    const repo = await get(`repos/${name}`, signal)
    if (repo?.private !== false || repo.full_name !== name) reject(403, '仅支持公开仓库。')
    const file = await get(`repos/${name}/readme`, signal)
    if (file?.encoding !== 'base64' || typeof file.content !== 'string')
      reject(422, '仓库没有可读取的 README。')
    const text = Buffer.from(file.content, 'base64').toString('utf8').trim()
    if (!text) reject(422, 'README 为空。')
    return { ...project(repo), text: text.slice(0, 20000), truncated: text.length > 20000 }
  }
  async function search(raw, signal) {
    const terms = keywords(raw)
    const q = encodeURIComponent(terms + ' is:public')
    const [projects, files] = await Promise.all([
      get(`search/repositories?q=${q}+in:name,description,readme&per_page=5`, signal),
      get(`search/code?q=${q}+in:file&per_page=6`, signal, true),
    ])
    if (!Array.isArray(projects?.items) || !Array.isArray(files?.items)) reject(502, 'GitHub 搜索结果无效。')
    const repos = projects.items.filter((r) => r?.private === false && safeRepo(r.full_name)).map(project)
    const code = []
    for (const file of files.items) {
      const r = file.repository
      if (
        r?.private !== false ||
        !safeRepo(r.full_name) ||
        typeof file.html_url !== 'string' ||
        !file.html_url.startsWith(page(r.full_name) + '/blob/') ||
        !URL.canParse(file.html_url) ||
        typeof file.path !== 'string' ||
        !/\.(?:[cm]?[jt]sx?|py|rs|go|java|cpp|cs|swift|kt|rb|c|h|php|lua|vue|sql|scala|r|dart)$/i.test(
          file.path,
        )
      )
        continue
      const fragment = file.text_matches?.find((m) => typeof m.fragment === 'string')?.fragment?.trim()
      if (!fragment) continue
      code.push({
        name: r.full_name + '/' + file.path.slice(0, 160),
        url: file.html_url,
        summary: fragment.slice(0, 650),
      })
    }
    return { repos, code, partial: !!(files.incomplete_results || projects.incomplete_results) }
  }
  async function request(body, signal) {
    if (body.action === 'mine') return mine(signal)
    if (body.action === 'read') return read(field(body.name, 150, '仓库名称'), signal)
    if (body.action === 'search') return search(body.query, signal)
    reject(400, '未知的 GitHub 操作。')
  }
  return { mine, read, search, request }
}
