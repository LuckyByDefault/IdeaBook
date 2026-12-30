import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { backup, DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { checksums, installerName } from './manifest.mjs'

export async function snapshot(directory, version) {
  installerName(version)
  const folder = join(directory, 'backups')
  await mkdir(folder, { recursive: true })
  const temp = join(folder, randomUUID() + '.tmp')
  const original = new DatabaseSync(join(directory, 'ideabook.sqlite'), { readOnly: true })
  try {
    await backup(original, temp)
    const copy = new DatabaseSync(temp)
    try {
      copy.exec('PRAGMA journal_mode=DELETE')
      if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('Invalid snapshot')
      copy.prepare('SELECT id FROM notes LIMIT 1').get()
    } finally {
      copy.close()
    }
    const hash = (await checksums(temp)).sha256
    const path = join(folder, `before-${version}-${hash.slice(0, 16)}.sqlite`)
    if (!existsSync(path)) await rename(temp, path)
    else if ((await checksums(path)).sha256 !== hash) throw Error('Existing backup is damaged')
    return path
  } finally {
    original.close()
    await rm(temp, { force: true })
  }
}

// Run before any migration, including manual upgrades from versions without an updater.
export async function prepareWorkspace(directory, version) {
  const marker = join(directory, 'backups', 'version')
  const previous = await readFile(marker, 'utf8').catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (version === previous) return async () => {}
  if (existsSync(join(directory, 'ideabook.sqlite'))) await snapshot(directory, version)
  return async () => {
    await mkdir(join(directory, 'backups'), { recursive: true })
    await writeFile(marker, version)
  }
}
