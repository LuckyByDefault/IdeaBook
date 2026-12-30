import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { openNotebook } from '../server/storage.mjs'
import {
  checksums,
  installerName,
  signaturePayload,
  verifyInstaller,
  verifyManifest,
} from '../desktop/manifest.mjs'
import { prepareWorkspace, snapshot } from '../desktop/snapshots.mjs'

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ideabook-release-test-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

test('Update authentication covers notes, filename, version, date, size and installer bytes', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const file = join(await temporary(t), 'fixture')
  await writeFile(file, 'trusted')
  const { size, sha512 } = await checksums(file)
  const info = {
    version: '2.0.0',
    releaseNotes: 'Improvements',
    releaseDate: new Date().toISOString(),
    files: [{ url: installerName('2.0.0'), size, sha512 }],
  }
  const signed = { ...info, signature: sign(null, signaturePayload(info), privateKey).toString('base64') }
  assert.deepEqual(verifyManifest({ ...signed, path: 'file:///fake' }, publicKey), info)
  assert.throws(() => verifyManifest(signed))
  for (const changed of [
    { version: '3.0.0' },
    { releaseNotes: 'altered' },
    { releaseDate: '2020-01-01' },
    { files: [] },
    { signature: '' },
    { files: [info.files[0], info.files[0]] },
    ...[{ size: size + 1 }, { url: '../fake.exe' }, { sha512: Buffer.alloc(64).toString('base64') }].map(
      (override) => ({ files: [{ ...info.files[0], ...override }] }),
    ),
  ])
    assert.throws(() => verifyManifest({ ...signed, ...changed }, publicKey))
  await verifyInstaller(file, info.files[0])
  await writeFile(file, 'altered')
  await assert.rejects(verifyInstaller(file, info.files[0]))
  for (const version of ['v1.2.0', '../1.2.0', '1.2.0-beta', '1.0.0/../../'])
    assert.throws(() => installerName(version))
})

test('Upgrade snapshots preserve open WAL changes and are readable without the source library', async (t) => {
  const dir = await temporary(t)
  const path = resolve(dir, 'ideabook.sqlite')
  const db = openNotebook(path)
  try {
    const id = db.mutate('confirm', { title: '示例', folder: '测试', content: '第一版' })
    const finish = await prepareWorkspace(dir, '1.2.0')
    await finish()
    await (
      await prepareWorkspace(dir, '1.2.0')
    )()
    const backups = join(dir, 'backups')
    const files = (await readdir(backups)).filter((name) => name.endsWith('.sqlite'))
    assert.equal(files.length, 1)
    db.mutate('confirm', { id, version: 1, title: '示例', folder: '测试', content: '第二版' })
    const second = await snapshot(dir, '1.3.0')
    for (const [file, content] of [
      [join(backups, files[0]), '第一版'],
      [second, '第二版'],
    ]) {
      const copy = new DatabaseSync(file, { readOnly: true })
      assert.equal(copy.prepare('SELECT content FROM notes WHERE id=?').get(id).content, content)
      copy.close()
    }
  } finally {
    db.close()
  }
})

test('Corrupt or inaccessible libraries fail closed before upgrade and a newer schema is never rewritten', async (t) => {
  const dir = await temporary(t)
  const path = join(dir, 'ideabook.sqlite')
  await assert.rejects(snapshot(dir, '1.2.0'))
  const db = new DatabaseSync(path)
  db.exec('PRAGMA user_version=999')
  db.close()
  assert.throws(() => openNotebook(path), /较新版本/)
  const untouched = new DatabaseSync(path, { readOnly: true })
  assert.equal(untouched.prepare('PRAGMA user_version').get().user_version, 999)
  assert.equal(untouched.prepare('SELECT count(*) AS n FROM sqlite_master').get().n, 0)
  untouched.close()
  await writeFile(path, 'invalid database')
  await assert.rejects(prepareWorkspace(dir, '1.2.0'))
})
