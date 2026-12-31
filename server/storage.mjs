import { DatabaseSync, backup } from 'node:sqlite'
import { randomUUID, createHash } from 'node:crypto'
import { defaults, rules, formats, hashPattern, keyPattern, publicUrl } from './knowledge.mjs'

export function reject(status, message) {
  throw Object.assign(new Error(message), { status })
}

export function field(input, max, label, optional = false) {
  if (typeof input !== 'string' || input.length > max || (!optional && !input.trim())) {
    reject(400, `请检查${label}，最多 ${max} 个字符。`)
  }
  return input.trim()
}

export function openNotebook(path) {
  const db = new DatabaseSync(path)
  if (db.prepare('PRAGMA user_version').get().user_version > 2) {
    db.close()
    const userMessage = '笔记库由较新版本创建。请升级 IdeaBook 或恢复与当前版本兼容的备份。'
    throw Object.assign(new Error(userMessage), { userMessage })
  }
  db.exec(`PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS folders(
      id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, color INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notes(
      id TEXT PRIMARY KEY, title TEXT NOT NULL, folder TEXT NOT NULL REFERENCES folders(id),
      content TEXT NOT NULL, updated INTEGER NOT NULL, starred INTEGER DEFAULT 0,
      deleted INTEGER DEFAULT 0, version INTEGER DEFAULT 1, example INTEGER DEFAULT 0
    );`)

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  const count = () => db.prepare('SELECT COUNT(*) AS n FROM folders').get().n
  function folderFor(name, allowExisting = true) {
    name = folderName(name)
    const current = db.prepare('SELECT * FROM folders WHERE name=?').get(name)
    if (current && !allowExisting) reject(409, '这个目录已存在。')
    if (current) return current.id
    const id = randomUUID()
    db.prepare('INSERT INTO folders VALUES(?,?,?)').run(id, name, count() % 6)
    return id
  }

  db.exec(`CREATE TABLE IF NOT EXISTS assets(hash TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS history(
      note TEXT REFERENCES notes(id) ON DELETE CASCADE, version INTEGER, snapshot TEXT, PRIMARY KEY(note,version)
    );
    CREATE TABLE IF NOT EXISTS config(id INTEGER PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS daily_ideas(day TEXT PRIMARY KEY, value TEXT, seen INTEGER NOT NULL DEFAULT 0);`)
  if (db.prepare('PRAGMA user_version').get().user_version < 2)
    transaction(() => {
      db.exec(`ALTER TABLE notes ADD COLUMN extra TEXT NOT NULL DEFAULT '{"assets":[],"links":[],"related":[],"review":0}';
      DELETE FROM notes WHERE example=1 AND version=1;
      UPDATE notes SET example=0 WHERE example=1;
      DELETE FROM folders WHERE name IN ('工作项目','生活随笔','灵感碎片','学习笔记')
        AND id NOT IN (SELECT folder FROM notes);
      PRAGMA user_version=2`)
      db.prepare('INSERT INTO config VALUES(1,?)').run(JSON.stringify({ ...defaults, since: Date.now() }))
    })
  function int(x, min, max) {
    if (!Number.isInteger(x) || x < min || x > max) reject(400, '请检查周期或时间设置。')
    return x
  }
  function folderName(name) {
    const parts = field(name, 65, '目录')
      .split('/')
      .map((x) => x.trim())
    if (parts.length > 2 || parts.some((x) => !x || x.length > 32))
      reject(400, '最多两级目录，用 / 分隔，每级 1～32 字。')
    return parts.join('/')
  }
  const preferences = () => ({
    ...defaults,
    ...JSON.parse(db.prepare('SELECT value FROM config WHERE id=1').get().value),
  })
  function savePrefs(prefs) {
    db.prepare('UPDATE config SET value=? WHERE id=1').run(JSON.stringify(prefs))
  }
  const unpack = (row) => row && { ...row, extra: JSON.parse(row.extra) }
  const find = (id) => unpack(db.prepare('SELECT * FROM notes WHERE id=?').get(id))
  const asset = (hash) => db.prepare('SELECT mime,bytes FROM assets WHERE hash=?').get(hash)
  function remember(old) {
    const name = db.prepare('SELECT name FROM folders WHERE id=?').get(old.folder).name
    db.prepare('INSERT INTO history VALUES(?,?,?)').run(
      old.id,
      old.version,
      JSON.stringify({ ...old, folderName: name }),
    )
    db.prepare(
      'DELETE FROM history WHERE note=? AND version NOT IN (SELECT version FROM history WHERE note=? ORDER BY version DESC LIMIT 30)',
    ).run(old.id, old.id)
  }
  function cleanAssets() {
    db.exec(`DELETE FROM assets WHERE hash NOT IN (
      SELECT json_extract(j.value,'$.hash') FROM notes,json_each(notes.extra,'$.assets') j
      UNION SELECT json_extract(j.value,'$.hash') FROM history,json_each(history.snapshot,'$.extra.assets') j
    )`)
  }
  // Reserve the date even when a source is removed, to avoid another automatic paid call.
  function forgetIdeas(id) {
    db.prepare(
      `UPDATE daily_ideas SET value=NULL,seen=1 WHERE EXISTS (
      SELECT 1 FROM json_each(daily_ideas.value,'$.sources') j WHERE json_extract(j.value,'$.id')=?
    )`,
    ).run(id)
  }
  function metadata(input) {
    const { assets = [], links = [], related = [], review = 0, record = '' } = input
    if (
      ![assets, links, related].every(Array.isArray) ||
      assets.length > 80 ||
      links.length > 60 ||
      related.length > 50
    )
      reject(400, '附件、来源或关联数量超出限制。')
    const keys = new Set()
    const items = assets.map((a) => {
      const key = field(a.key, 48, '附件标识')
      if (!keyPattern.test(key) || keys.has(key)) reject(400, '附件标识重复或无效。')
      keys.add(key)
      let hash = a.hash
      if (typeof a.data === 'string') {
        const match = /^data:([\w/+-]+);base64,/.exec(a.data)
        if (!match || !formats.has(match[1])) reject(400, '不支持的附件类型。')
        const bytes = Buffer.from(a.data.slice(match[0].length), 'base64')
        if (!bytes.length || bytes.length > 80 * 1024 * 1024) reject(413, '附件为空或超过 80 MB。')
        hash = createHash('sha256').update(bytes).digest('hex')
        db.prepare('INSERT OR IGNORE INTO assets VALUES(?,?,?)').run(hash, match[1], bytes)
      }
      if (!hashPattern.test(hash)) reject(400, '缺少附件。')
      const stored = db.prepare('SELECT mime FROM assets WHERE hash=?').get(hash)
      if (!stored) reject(409, '附件已不存在，请重新添加。')
      return { key, name: field(a.name, 240, '附件名称'), hash, mime: stored.mime }
    })
    return {
      assets: items,
      review: int(review, 0, 3650),
      record: field(record, 150000, '原始记录', true),
      related: [...new Set(related.map((x) => field(x, 64, '关联笔记')))],
      links: links.map((l) => {
        if (!publicUrl(l.url)) reject(400, '来源网址不正确。')
        return { title: field(l.title, 500, '来源名称', true), url: field(l.url, 8192, '网址') }
      }),
    }
  }
  function snapshot() {
    return {
      folders: db.prepare('SELECT * FROM folders ORDER BY rowid').all(),
      notes: db.prepare('SELECT * FROM notes ORDER BY updated DESC').all().map(unpack),
      prefs: preferences(),
      defaultRules: rules,
    }
  }
  function mutate(action, data) {
    return transaction(() => {
      if (action === 'addFolder') return folderFor(folderName(data.name), false)
      if (action === 'preferences') {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.time)) reject(400, '时间格式错误。')
        const p = preferences()
        const changed = ['enabled', 'time', 'weekday', 'day', 'monthly'].some((k) => p[k] !== data[k])
        savePrefs({
          ...p,
          rules: field(data.rules, 12000, '整理规范'),
          memory: field(data.memory, 4000, '偏好', true),
          enabled: !!data.enabled,
          time: data.time,
          weekday: int(data.weekday, 0, 6),
          monthly: !!data.monthly,
          day: int(data.day, 1, 28),
          backup: !!data.backup,
          ...(changed ? { since: Date.now(), snooze: 0 } : {}),
        })
        return
      }
      if (action === 'reviewed' || action === 'snooze') {
        const p = preferences()
        if (action === 'reviewed') {
          p.since = Date.now()
          p.snooze = 0
        } else p.snooze = Date.now() + 86400000
        return savePrefs(p)
      }
      if (action === 'renameFolder' || action === 'deleteFolder') {
        const id = field(data.id, 64, '目录')
        if (!db.prepare('SELECT 1 FROM folders WHERE id=?').get(id)) reject(404, '目录已不存在。')
        if (action === 'deleteFolder') {
          if (db.prepare('SELECT 1 FROM notes WHERE folder=?').get(id))
            reject(409, '目录中还有笔记，请先移出或清空，包括回收站中的笔记。')
          db.prepare('DELETE FROM folders WHERE id=?').run(id)
        } else {
          const name = folderName(data.name)
          if (db.prepare('SELECT 1 FROM folders WHERE name=? AND id!=?').get(name, id))
            reject(409, '这个目录已存在。')
          db.prepare('UPDATE folders SET name=? WHERE id=?').run(name, id)
          db.prepare('UPDATE notes SET version=version+1 WHERE folder=?').run(id)
        }
        return
      }
      if (!['confirm', 'star', 'trash', 'restore', 'purge', 'renew'].includes(action)) reject(400, '未知操作。')
      let id
      if (data.id || action !== 'confirm') {
        id = field(data.id, 64, '笔记编号')
        const old = db.prepare('SELECT * FROM notes WHERE id=?').get(id)
        if (!old || data.version !== old.version)
          reject(409, '笔记已在其他地方更改，请保留草稿并重新打开最新版本。')
        if (Boolean(old.deleted) !== ['restore', 'purge'].includes(action))
          reject(409, '笔记状态已变更，请刷新后重试。')
      }
      if (action === 'confirm') {
        const title = field(data.title, 120, '标题')
        const content = field(data.content, 150000, '正文', true)
        const folder = folderFor(data.folder)
        const old = id ? find(id) : null
        const extra = metadata(data.extra ?? old?.extra ?? {})
        if (!content && !extra.assets.length && !extra.links.length) reject(400, '请填写笔记或添加资料。')
        const now = Date.now()
        if (old) {
          if (data.merge) {
            const other = find(field(data.merge.id, 64, '笔记编号'))
            if (!other || other.id === id || other.deleted || other.version !== data.merge.version)
              reject(409, '合并来源已变更，请重新核对。')
            db.prepare('UPDATE notes SET deleted=?,version=version+1 WHERE id=?').run(now, other.id)
            forgetIdeas(other.id)
          }
          remember(old)
          db.prepare(
            'UPDATE notes SET title=?,folder=?,content=?,updated=?,version=version+1,extra=? WHERE id=?',
          ).run(title, folder, content, now, JSON.stringify(extra), id)
          if (old.version >= 30) cleanAssets()
        } else {
          id = randomUUID()
          db.prepare('INSERT INTO notes(id,title,folder,content,updated,extra) VALUES(?,?,?,?,?,?)').run(
            id,
            title,
            folder,
            content,
            now,
            JSON.stringify(extra),
          )
        }
      } else if (action === 'renew') {
        db.prepare("UPDATE notes SET extra=json_set(extra,'$.checked',?),version=version+1 WHERE id=?").run(
          Date.now(),
          id,
        )
      } else if (action === 'star') {
        db.prepare('UPDATE notes SET starred=1-starred,version=version+1 WHERE id=?').run(id)
      } else if (action === 'purge') {
        forgetIdeas(id)
        db.prepare('DELETE FROM notes WHERE id=? AND deleted>0').run(id)
        cleanAssets()
      } else {
        if (action === 'trash') forgetIdeas(id)
        db.prepare('UPDATE notes SET deleted=?,version=version+1 WHERE id=?').run(
          action === 'trash' ? Date.now() : 0,
          id,
        )
      }
      return id
    })
  }

  return {
    offline: () => db.prepare('SELECT value FROM config WHERE id=4').get()?.value === '1',
    setOffline: (value) => db.prepare('INSERT OR REPLACE INTO config VALUES(4,?)').run(value ? '1' : '0'),
    daily: {
      settings: () => JSON.parse(db.prepare('SELECT value FROM config WHERE id=3').get()?.value ?? 'null'),
      configure: (value) => db.prepare('INSERT OR REPLACE INTO config VALUES(3,?)').run(JSON.stringify(value)),
      candidates: (folder) =>
        db
          .prepare(
            `SELECT id,version,title,folder,updated,starred FROM notes
        WHERE deleted=0 AND length(trim(content))>0 AND (?='' OR folder=?) ORDER BY updated DESC,id`,
          )
          .all(folder, folder),
      has: (day) => !!db.prepare('SELECT 1 FROM daily_ideas WHERE day=?').get(day),
      history: () =>
        db
          .prepare('SELECT * FROM daily_ideas WHERE value IS NOT NULL ORDER BY day DESC LIMIT 30')
          .all()
          .map((row) => ({ ...JSON.parse(row.value), day: row.day, seen: !!row.seen })),
      read: (day) => db.prepare('UPDATE daily_ideas SET seen=1 WHERE day=?').run(day),
      put: (day, idea) =>
        transaction(() => {
          for (const source of idea.sources) {
            const actual = find(source.id)
            if (!actual || actual.deleted || actual.version !== source.version)
              reject(409, '来源笔记已变化，请重新生成。')
          }
          const result = db
            .prepare('INSERT OR IGNORE INTO daily_ideas(day,value) VALUES(?,?)')
            .run(day, JSON.stringify(idea))
          db.exec(
            'DELETE FROM daily_ideas WHERE day NOT IN (SELECT day FROM daily_ideas ORDER BY day DESC LIMIT 30)',
          )
          return !!result.changes
        }),
    },
    // This row is never part of the public preferences or the model context.
    access: () => JSON.parse(db.prepare('SELECT value FROM config WHERE id=2').get()?.value ?? '{}'),
    saveAccess: (value) => db.prepare('INSERT OR REPLACE INTO config VALUES(2,?)').run(JSON.stringify(value)),
    snapshot,
    mutate,
    find,
    asset,
    preferences,
    backup: (file) => backup(db, file),
    setBackupTime: (backupAt) => savePrefs({ ...preferences(), backupAt }),
    history: (id) =>
      db
        .prepare('SELECT snapshot FROM history WHERE note=? ORDER BY version DESC')
        .all(id)
        .map((x) => JSON.parse(x.snapshot)),
    close: () => db.close(),
  }
}
