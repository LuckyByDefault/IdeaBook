import { createPrivateKey, sign } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checksums, installerName, repository, signaturePayload, verifyManifest } from '../desktop/manifest.mjs'

const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const filename = installerName(version)
if (process.env.GITHUB_REPOSITORY !== repository || process.env.GITHUB_REF !== 'refs/tags/v' + version)
  throw Error('Only a matching release tag on the upstream repository can be published')
const folder = 'release/windows'
const { size, sha256, sha512 } = await checksums(join(folder, filename))
const changelog = (await readFile('CHANGELOG.md', 'utf8')).replaceAll('\r', '')
const section = changelog.split(/^## /m).find((entry) => entry.startsWith(version + '\n'))
const releaseNotes = section?.slice(version.length).trim()
if (!releaseNotes) throw Error('Missing changelog entry')
const manifest = {
  version,
  files: [{ url: filename, size, sha512 }],
  releaseDate: new Date().toISOString(),
  releaseNotes,
}
const key = createPrivateKey({
  key: Buffer.from(process.env.IDEABOOK_UPDATE_KEY.trim(), 'base64'),
  format: 'der',
  type: 'pkcs8',
})
delete process.env.IDEABOOK_UPDATE_KEY
manifest.signature = sign(null, signaturePayload(manifest), key).toString('base64')
verifyManifest(manifest)
const save = (name, value) => writeFile(join(folder, name), value + '\n')
// JSON is also a YAML document. The client can parse this without enabling YAML object deserialization.
await save('latest.yml', JSON.stringify(manifest, null, 2))
await save('SHA256SUMS.txt', sha256 + '  ' + filename)
await save(
  'notes.md',
  [
    '## Windows x64',
    `下载下方的 **${filename}**。已有旧版请先备份并从托盘退出。`,
    'Download the installer below. Back up your library and quit IdeaBook before upgrading.',
    '本版未使用 Windows Authenticode 签名。The Windows publisher may appear as unknown.',
    '',
    releaseNotes,
    '',
    'SHA-256',
    '',
    '    ' + sha256,
    '',
  ].join('\n'),
)
