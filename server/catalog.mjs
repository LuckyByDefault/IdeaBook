import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { field, reject } from './storage.mjs'

export const catalogFile = (home, id) => join(home, 'github-' + id.slice(0, 20) + '.sqlite')

export function eligible(f) {
  return (
    f.type === 'blob' &&
    ['100644', '100755'].includes(f.mode) &&
    Number.isInteger(f.size) &&
    f.size > 0 &&
    f.size <= 262144 &&
    typeof f.path === 'string' &&
    f.path.length < 768 &&
    !/(?:^|\/)(?:\.{1,2}|\.git|\.ssh|\.aws|node_modules|target|dist|out|build|vendor|\.?venv|\.next|coverage|__pycache__)(?:\/|$)|(?:secret|credential|passwd|password|\.env|private[-_]?key|token[s]?\.|id_rsa|\.min\.|\.bundle\.|lock\.|[\\\x00-\x1f])/i.test(
      f.path,
    ) &&
    /(?:\.(?:mdx?|rst|txt|adoc|[cm]?[jt]sx?|pyi?|rs|go|java|cpp|cc|cxx|cs|swift|kt|rb|c|hpp|h|php|lua|vue|sql|scala|r|dart|html?|css|scss|svelte|m|mm|sh|ps1|tex|zig|cu|ino|ipynb)|(?:^|\/)(?:readme|dockerfile|makefile))$/i.test(
      f.path,
    )
  )
}
function usable(text) {
  return (
    typeof text === 'string' &&
    !!text.trim() &&
    !/[\0\uFFFD]|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:github_pat_|gh[pousr]_|sk-)[\w-]{18,}|(?:api[_-]?key|password|access[_-]?token)\s*[:=]\s*["'][^"'\s]{8,}/i.test(
      text,
    )
  )
}
function words(query) {
  const terms = new Set()
  for (const v of query.toLowerCase().match(/[a-z0-9_+.-]{2,}|[\p{Script=Han}]+/gu) || []) {
    if (!/\p{Script=Han}/u.test(v) || v.length === 1) terms.add(v)
    else for (let i = 1; i < v.length; i++) terms.add(v.slice(i - 1, i + 1))
  }
  return [...terms].slice(0, 40)
}

// A separate, local-only database. It is never attached to the notes database or exported to MCP.
export function repositoryLibrary(path, github) {
  let db,
    syncing = false,
    generation = randomUUID()
  function open() {
    if (db) return db
    mkdirSync(dirname(path), { recursive: true })
    db = new DatabaseSync(path)
    db.exec(`PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS projects(name TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS files(repo TEXT, path TEXT, sha TEXT, content TEXT, PRIMARY KEY(repo,path));
      CREATE TABLE IF NOT EXISTS status(info TEXT);`)
    return db
  }
  function status() {
    const info = (db || existsSync(path)) && open().prepare('SELECT info FROM status').get()?.info
    return info ? JSON.parse(info) : { count: 0, files: 0 }
  }
  function apply(fn) {
    open().exec('BEGIN IMMEDIATE')
    try {
      fn()
      db.exec('COMMIT')
      generation = randomUUID()
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  function clear() {
    if (syncing) reject(409, '仓库正在同步。')
    apply(() => db.exec('DELETE FROM files; DELETE FROM projects; DELETE FROM status'))
    db.exec('VACUUM')
    return status()
  }
  async function sync(signal) {
    if (syncing) reject(409, '已在同步仓库，请稍候。')
    syncing = true
    try {
      const { login, repos } = await github.mine(signal)
      const old = status()
      if (old.login && old.login !== login)
        reject(409, 'GitHub 登录账号已改变。请切换回原账号或清除本机仓库副本。')
      const changes = []
      let skipped = 0
      const existing = open().prepare('SELECT sha FROM files WHERE repo=? AND path=?')
      for (const repo of repos) {
        signal.throwIfAborted()
        const tree = await github.tree(repo, signal)
        const files = tree.filter(eligible)
        skipped += tree.filter((f) => f.type === 'blob').length - files.length
        const pending = files.filter((f) => existing.get(repo.name, f.path)?.sha !== f.sha)
        for (let i = 0; i < pending.length; i += 32) {
          signal.throwIfAborted()
          const batch = pending.slice(i, i + 32)
          const contents = await github.blobs(repo, batch, signal)
          batch.forEach((f, j) => {
            f.content = usable(contents[j]) ? contents[j] : null
            if (!f.content) skipped++
          })
        }
        changes.push({ repo, files })
      }
      if ((await github.identity(signal)) !== login) reject(409, '登录账号已改变，同步已取消。')
      signal.throwIfAborted()
      apply(() => {
        const previous = db.prepare('SELECT name FROM projects').all()
        const current = new Set(repos.map((r) => r.name))
        for (const r of previous)
          if (!current.has(r.name)) db.prepare('DELETE FROM files WHERE repo=?').run(r.name)
        db.exec('DELETE FROM projects; DELETE FROM status')
        const add = db.prepare('INSERT OR REPLACE INTO files VALUES(?,?,?,?)')
        const del = db.prepare('DELETE FROM files WHERE repo=? AND path=?')
        for (const { repo, files } of changes) {
          db.prepare('INSERT INTO projects VALUES(?,?)').run(repo.name, JSON.stringify(repo))
          const keep = new Set()
          for (const f of files) {
            if (f.content === null) continue
            keep.add(f.path)
            if (f.content) add.run(repo.name, f.path, f.sha, f.content)
          }
          for (const f of db.prepare('SELECT path FROM files WHERE repo=?').all(repo.name))
            if (!keep.has(f.path)) del.run(repo.name, f.path)
        }
        const info = {
          login,
          count: repos.length,
          private: repos.filter((r) => r.private).length,
          files: db.prepare('SELECT count(*) AS n FROM files').get().n,
          skipped,
          updated: Date.now(),
        }
        db.prepare('INSERT INTO status VALUES(?)').run(JSON.stringify(info))
      })
      return status()
    } finally {
      syncing = false
    }
  }
  function listing() {
    const info = status()
    return {
      ...info,
      repos: info.count
        ? db
            .prepare('SELECT value FROM projects ORDER BY name')
            .all()
            .map((r) => JSON.parse(r.value))
        : [],
    }
  }
  function lookup(session, raw, scope) {
    const question = field(raw, 2000, '问题')
    const { repos, ...info } = listing()
    if (!info.updated) reject(400, '请先从输入框下方的 GitHub 同步个人仓库到本机。')
    const terms = words(question)
    const results = []
    const entries = db.prepare('SELECT path,content FROM files WHERE repo=? ORDER BY path')
    for (const repo of repos) {
      if (scope && scope !== repo.name) continue
      const header = [repo.name, repo.language, repo.summary].filter(Boolean).join(' · ')
      const title = header.toLowerCase()
      const weight = terms.filter((t) => title.includes(t)).length * 4
      const matches = []
      for (const file of entries.iterate(repo.name)) {
        const name = file.path.toLowerCase()
        const readme = /^readme(?:\.|$)/.test(name)
        const text = file.content.toLowerCase()
        let pos = Infinity,
          score = readme ? weight : 0
        for (const term of terms) {
          if (name.includes(term)) score += 3
          const i = text.indexOf(term)
          if (i >= 0) {
            score++
            pos = Math.min(pos, i)
          }
        }
        if (!score) continue
        const start = Number.isFinite(pos) ? Math.max(0, pos - 400) : 0
        matches.push({
          score: score + (readme ? 2 : 0),
          name: repo.name + '/' + file.path,
          private: repo.private,
          url:
            repo.url +
            '/blob/' +
            encodeURIComponent(repo.branch) +
            '/' +
            file.path.split('/').map(encodeURIComponent).join('/'),
          excerpt: file.content.slice(start, start + 1600),
        })
      }
      if (weight && !matches.length) matches.push({ ...repo, score: weight, excerpt: header })
      matches.sort((a, b) => b.score - a.score)
      results.push(...matches.slice(0, scope ? 12 : 4))
    }
    results.sort((a, b) => b.score - a.score)
    const selection = results.slice(0, 12),
      ticket = randomUUID()
    session.review = { ticket, question, selection, generation, until: Date.now() + 600000 }
    return { ...info, ticket, matched: results.length, results: selection }
  }
  function approved(session, input) {
    const review = session.review
    delete session.review
    const list = input.repositories
    if (
      !review ||
      review.generation !== generation ||
      review.until < Date.now() ||
      input.ticket !== review.ticket ||
      field(input.question, 2000, '问题') !== review.question ||
      !Array.isArray(list) ||
      !list.length ||
      list.length > 6 ||
      new Set(list).size !== list.length ||
      list.some((i) => !Number.isInteger(i) || !review.selection[i])
    )
      reject(409, '请重新检索并确认本次要引用的仓库资料。')
    return list.map((i) => ({ title: review.selection[i].name, content: review.selection[i].excerpt }))
  }
  function preview(name) {
    const repo = listing().repos.find((r) => r.name === name)
    if (!repo) reject(404, '本机没有这个仓库。')
    const row = db
      .prepare(
        "SELECT content FROM files WHERE repo=? AND lower(path) GLOB 'readme*' ORDER BY length(path) LIMIT 1",
      )
      .get(name)
    const text = row?.content || repo.summary || '暂无 README，可在知识库问答里按关键词查找源文件。'
    return { ...repo, text: text.slice(0, 20000), truncated: text.length > 20000 }
  }
  return { status, sync, listing, clear, lookup, approved, preview, close: () => db?.close() }
}
