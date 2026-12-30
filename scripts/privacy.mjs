import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { installerName } from '../desktop/manifest.mjs'

const root = new Set([
  '.dockerignore',
  '.env.example',
  '.gitignore',
  '.gitattributes',
  'Caddyfile',
  'compose.yaml',
  'Dockerfile',
  'index.html',
  'package.json',
  'package-lock.json',
  'README.md',
  'README.en.md',
  'docs/guide.md',
  'docs/guide.en.md',
  'CHANGELOG.md',
  'LICENSE',
  'SECURITY.md',
  'CONTRIBUTING.md',
  'tsconfig.json',
  'vite.config.ts',
  '启动笔记.cmd',
  'public/mark.svg',
  'desktop/ideabook.ico',
  'desktop/app-update.yml',
  '.github/workflows/windows.yml',
  '.github/pull_request_template.md',
])
const source =
  /^(?:(?:server|scripts|tests)\/[\w.-]+\.mjs|desktop\/[\w.-]+\.[cm]js|src\/[\w.-]+\.(?:tsx?|css)|\.github\/ISSUE_TEMPLATE\/[\w-]+\.md)$/
const sensitive = [
  [
    'local path',
    /(?:[a-z]:[\\/]+(?:users|project|documents and settings|work|repos|dev)[\\/]+|\/(?:Users|home)\/[\w.-]+\/)/i,
  ],
  [
    'access token',
    /(?:\bsk-[\w-]{20,}|gh[pousr]_[a-zA-Z0-9]{25,}|github_pat_[\w]{35,}|AKIA[A-Z0-9]{16}|npm_[A-Za-z0-9]{30,})/,
  ],
  ['private key', /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|MC4CAQAwBQYDK2VwBCIEI[A-Za-z0-9+/]{40,}/],
  ['URL credentials', /https?:\/\/[^\s/@:]+:[^\s/@]+@/],
  [
    'environment secret',
    /^[ \t]*(?:DEEPSEEK_API_KEY|APP_PASSWORD|NUTSTORE_(?:EMAIL|PASSWORD)|IDEABOOK_UPDATE_KEY)[ \t]*=[ \t]*\S+/m,
  ],
  [
    'personal email',
    /\b[\w.+-]+@(?!example\.(?:com|net|org)\b|users\.noreply\.github\.com\b)[\w.-]+\.[a-z]{2,}\b/i,
  ],
]
function inspect(path, bytes, vendor = false) {
  if (bytes.includes('SQLite format 3\0')) throw Error('Database detected in ' + path)
  if (path.endsWith('.ico')) return
  const text = bytes.toString('utf8')
  if (!vendor && (text.includes('\0') || text.includes('\uFFFD'))) throw Error('Unexpected binary in ' + path)
  for (const [kind, pattern] of sensitive) {
    if (vendor && kind === 'personal email') continue
    // The npm deprecation notice for glob contains its maintainer's support address.
    const input =
      path === 'package-lock.json' && kind === 'personal email'
        ? text.replaceAll('by contacting i' + '@izs.me', '')
        : text
    if (pattern.test(input)) throw Error('Review ' + kind + ' in ' + path)
  }
  if (path === '.env.example') {
    for (const line of text.split(/\r?\n/)) {
      if (
        line &&
        !line.startsWith('#') &&
        !/^(?:HOST=127\.0\.0\.1|PORT=3210|DATA_DIR=\.\/data|DEEPSEEK_MODEL=[\w-]+|[A-Z_]+=)$/.test(line)
      )
        throw Error('Unexpected configuration template value')
    }
  }
}
function git(...args) {
  return execFileSync('git', args, { maxBuffer: 8 * 1024 * 1024 })
}

// Inspect the exact blobs in the index, including partially staged files.
const entries = git('ls-files', '--stage', '-z').toString().split('\0').filter(Boolean)
const tracked = new Map()
const blobs = execFileSync('git', ['cat-file', '--batch'], {
  input: entries.map((entry) => entry.split(' ')[1] + '\n').join(''),
  maxBuffer: 16 * 1024 * 1024,
})
let offset = 0
for (const entry of entries) {
  const [meta, path] = entry.split('\t')
  const [mode, hash, stage] = meta.split(' ')
  if (stage !== '0' || !/^100(?:644|755)$/.test(mode) || !(root.has(path) || source.test(path)))
    throw Error('Unapproved file, link or merge conflict in Git index')
  const end = blobs.indexOf(10, offset)
  const [oid, type, size] = blobs.subarray(offset, end).toString().split(' ')
  if (oid !== hash || type !== 'blob') throw Error('Expected Git blob')
  const bytes = blobs.subarray(end + 1, end + 1 + Number(size))
  offset = end + 2 + Number(size)
  inspect(path, bytes)
  tracked.set(path, bytes)
}
const pkg = JSON.parse(tracked.get('package.json'))
const lock = JSON.parse(tracked.get('package-lock.json'))
if (lock.version !== pkg.version || lock.packages[''].version !== pkg.version)
  throw Error('Package versions differ')
for (const dep of Object.values(lock.packages)) {
  if (dep.resolved && (!dep.resolved.startsWith('https://registry.npmjs.org/') || !dep.integrity))
    throw Error('Unapproved npm dependency source')
}
console.log('Reviewed Git index and dependency sources:', entries.length, 'files')

if (process.argv.includes('--package')) {
  const { listPackage, statFile, extractFile } = await import('@electron/asar')
  const dir = 'release/windows'
  const resources = join(dir, 'win-unpacked', 'resources')
  const archive = join(resources, 'app.asar')
  const allowed = new Set([
    'app.asar',
    'default_app.asar',
    'app-update.yml',
    'mcp.mjs',
    'elevate.exe',
    'LICENSE.txt',
    'third-party.md',
  ])
  for (const name of readdirSync(resources)) {
    if (!allowed.has(name)) throw Error('Unexpected resource ' + name)
  }
  const notices = readFileSync(join(resources, 'third-party.md'))
  inspect('third-party.md', notices, true)
  if (!notices.toString().includes('## react - ') || !notices.equals(readFileSync('dist/third-party.md')))
    throw Error('Missing third-party licenses')
  for (const [file, path] of [
    ['app-update.yml', 'desktop/app-update.yml'],
    ['mcp.mjs', 'server/mcp.mjs'],
    ['LICENSE.txt', 'LICENSE'],
  ]) {
    const normalized = readFileSync(join(resources, file), 'utf8').replaceAll('\r\n', '\n')
    if (normalized !== tracked.get(path).toString()) throw Error('Untracked resource content ' + file)
  }
  const paths = new Set()
  for (const entry of listPackage(archive)) {
    const path = entry.replaceAll('\\', '/').replace(/^\//, '')
    const native = join(...path.split('/'))
    const stat = statFile(archive, native, false)
    if (stat.files) continue
    if (
      stat.link ||
      stat.unpacked ||
      /(?:^|\/)(?:\.env[^/]*|workspace\.json|chatgpt-registration\.json|[^/]+\.(?:sqlite.*|db|pem|dpapi|pfx|key|log|bak|zip))$/i.test(
        path,
      )
    )
      throw Error('Unsafe package entry ' + path)
    paths.add(path)
    if (path.startsWith('node_modules/')) continue
    if (
      !(
        path === 'package.json' ||
        /^(?:server|desktop)\/[\w.-]+\.(?:[cm]js|ico)$/.test(path) ||
        /^dist\/(?:index\.html|mark\.svg|assets\/[\w.-]+\.(?:js|mjs|css|wasm))$/.test(path)
      )
    )
      throw Error('Unexpected app file ' + path)
    const bytes = extractFile(archive, native)
    inspect(path, bytes, path.startsWith('dist/'))
    if (/^(server|desktop)\//.test(path) && !bytes.equals(tracked.get(path)))
      throw Error('Untracked app content in ' + path)
  }
  for (const file of [
    'desktop/updates.mjs',
    'desktop/manifest.mjs',
    'node_modules/electron-updater/package.json',
    'dist/index.html',
  ])
    if (!paths.has(file)) throw Error('Missing runtime file ' + file)
  const installers = readdirSync(dir).filter((name) => /^IdeaBook-Setup-.*-x64\.exe$/.test(name))
  if (!installers.includes(installerName(pkg.version)) || (process.env.CI && installers.length !== 1))
    throw Error('Unexpected installer set')
  console.log('Checked Windows resources and archive:', paths.size, 'files')
}
