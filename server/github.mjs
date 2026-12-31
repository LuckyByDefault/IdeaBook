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
  private: r.private,
  id: r.id,
  branch: r.default_branch,
  url: page(r.full_name),
  summary: String(r.description || '').slice(0, 400),
  language: r.language || '',
  updated: r.pushed_at,
})

// Fixed REST reads and a read-only blob query. The CLI retains its login.
export function githubClient({ run = promisify(execFile), proxy = githubProxy } = {}) {
  let route,
    expires = 0
  async function get(endpoint, signal, match = false, optional = false, document) {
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
          document ? 'POST' : 'GET',
          '-H',
          match ? 'Accept: application/vnd.github.text-match+json' : 'Accept: application/vnd.github+json',
          endpoint,
          ...(document ? ['-f', 'query=' + document] : []),
        ],
        {
          windowsHide: true,
          signal,
          timeout: 30000,
          maxBuffer: 20 * 1024 * 1024,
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
    } catch (e) {
      if (signal?.aborted) throw signal.reason
      if (endpoint.includes('/git/trees/') && /Git Repository is empty/i.test(e.stderr || ''))
        return { tree: [] }
      if (optional && /HTTP 404\b/.test(e.stderr || '')) return null
      reject(502, '无法读取 GitHub，请检查网络、请求额度及 GitHub CLI 登录状态（gh auth login）。')
    }
  }
  async function identity(signal) {
    const { login } = await get('user', signal)
    if (!safeRepo(login + '/check')) reject(502, 'GitHub 账号信息无效。')
    return login
  }
  function owned(name, login) {
    return safeRepo(name) && name.split('/')[0].toLowerCase() === login.toLowerCase()
  }
  async function mine(signal) {
    const login = await identity(signal)
    const repos = new Map()
    for (let n = 1; ; n++) {
      const rows = await get(
        `user/repos?affiliation=owner&visibility=all&sort=full_name&direction=asc&per_page=100&page=${n}`,
        signal,
      )
      if (!Array.isArray(rows)) reject(502, '无法读取个人仓库。')
      const before = repos.size
      for (const r of rows) {
        if (owned(r?.full_name, login) && typeof r.private === 'boolean') repos.set(r.full_name, project(r))
      }
      if (rows.length < 100) break
      if (repos.size === before) reject(502, 'GitHub 分页异常，请稍后刷新仓库。')
    }
    return {
      login,
      repos: [...repos.values()].sort((a, b) => (b.updated || '').localeCompare(a.updated || '')),
    }
  }
  async function readme(repo, signal) {
    const file = await get(`repos/${repo.name}/readme`, signal, false, true)
    const text =
      file?.encoding === 'base64' && typeof file.content === 'string'
        ? Buffer.from(file.content, 'base64').toString('utf8').trim()
        : ''
    return { ...repo, text: text.slice(0, 20000), truncated: text.length > 20000 }
  }
  // A public preview or a scheduled task must not gain private access on a visibility change.
  async function read(name, signal, own = false) {
    if (!safeRepo(name)) reject(400, '仓库名称无效。')
    if (own && !owned(name, await identity(signal))) reject(403, '请重新选择当前登录账号的仓库。')
    const repo = await get(`repos/${name}`, signal)
    if (repo?.full_name !== name || typeof repo.private !== 'boolean') reject(403, '仓库已更名或不可用。')
    if (repo.private) reject(403, '该操作仅支持公开仓库。')
    const result = await readme(project(repo), signal)
    if (!result.text) {
      reject(422, '仓库没有可读取的 README。')
    }
    return result
  }
  async function search(raw, signal) {
    const terms = keywords(raw)
    const login = await identity(signal)
    const q = encodeURIComponent(terms + ' is:public -user:' + login)
    const allowed = (r) => safeRepo(r?.full_name) && r.private === false && !owned(r.full_name, login)
    const [projects, files] = await Promise.all([
      get(`search/repositories?q=${q}+in:name,description,readme&per_page=5`, signal),
      get(`search/code?q=${q}+in:file&per_page=6`, signal, true),
    ])
    if (!Array.isArray(projects?.items) || !Array.isArray(files?.items)) reject(502, 'GitHub 搜索结果无效。')
    const repos = projects.items.filter(allowed).map(project)
    const code = []
    for (const file of files.items) {
      const r = file.repository
      if (
        !allowed(r) ||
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
        private: r.private,
        name: r.full_name + '/' + file.path.slice(0, 160),
        url: file.html_url,
        summary: fragment.slice(0, 650),
      })
    }
    return { repos, code, partial: !!(files.incomplete_results || projects.incomplete_results) }
  }
  async function tree(repo, signal) {
    if (!safeRepo(repo.name)) reject(400, '仓库名称无效。')
    if (!repo.branch || !repo.updated) return []
    const data = await get(`repos/${repo.name}/git/trees/HEAD?recursive=1`, signal)
    if (!Array.isArray(data?.tree) || data.truncated) reject(422, '未能取得完整目录，本机资料保持原样。')
    return data.tree
  }
  // GitHub batches these read-only object lookups via GraphQL. Only known blob IDs enter the query.
  async function blobs(repo, files, signal) {
    if (
      !safeRepo(repo.name) ||
      !files.length ||
      files.length > 32 ||
      !files.every((f) => /^[a-f0-9]{40}$/.test(f.sha))
    )
      reject(400, '无效的仓库文件编号。')
    const [owner, name] = repo.name.split('/')
    const fields = files
      .map((file, i) => `f${i}: object(oid:"${file.sha}") { ... on Blob { oid text isTruncated } }`)
      .join(' ')
    const query = `query { repository(owner:"${owner}",name:"${name}") { nameWithOwner isPrivate ${fields} } }`
    const { data } = await get('graphql', signal, false, false, query)
    const source = data?.repository
    if (source?.nameWithOwner !== repo.name || source.isPrivate !== repo.private)
      reject(409, '仓库权限或名称有变化，请重新同步。')
    return files.map((f, i) => {
      const b = source['f' + i]
      if (!b || b.oid !== f.sha || b.isTruncated) reject(422, '文件读取不完整，请重新同步。')
      return b.text
    })
  }
  async function request(body, signal) {
    if (body.action === 'mine') return mine(signal)
    if (body.action === 'read') return read(field(body.name, 150, '仓库名称'), signal)
    if (body.action === 'search') return search(body.query, signal)
    reject(400, '未知的 GitHub 操作。')
  }
  return { mine, read, search, request, tree, blobs, identity }
}
