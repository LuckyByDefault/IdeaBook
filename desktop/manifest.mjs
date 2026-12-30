import { createHash, createPublicKey, verify } from 'node:crypto'
import { createReadStream } from 'node:fs'

export const repository = 'LuckyByDefault/IdeaBook'
export const releases = `https://github.com/${repository}/releases`
const publicKey = createPublicKey({
  key: Buffer.from('MCowBQYDK2VwAyEAS8o4GesOOXG4OZdgoszwqsX8/+Vtl+hjaKE1jwGQCjE=', 'base64'),
  type: 'spki',
  format: 'der',
})

export function installerName(version) {
  if (typeof version !== 'string' || !/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(version))
    throw Error('Expected a stable release version')
  return `IdeaBook-Setup-${version}-x64.exe`
}

export function signaturePayload({ version, files: [file], releaseDate, releaseNotes }) {
  return Buffer.from(
    JSON.stringify([
      'io.ideabook.notes/win32/x64/v1',
      version,
      file.url,
      file.size,
      file.sha512,
      releaseDate,
      releaseNotes,
    ]),
  )
}

// Only return authenticated fields. Never accept a download host, executable path or installer options from the network.
export function verifyManifest(data, key = publicKey) {
  const { version, files, releaseDate, releaseNotes, signature } = data
  if (!Array.isArray(files) || files.length !== 1) throw Error('Expected exactly one installer')
  const { url, size, sha512 } = files[0]
  const validBase64 = (s) => typeof s === 'string' && /^[a-zA-Z0-9+/]{86}==$/.test(s)
  if (
    url !== installerName(version) ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 1024 ** 3 ||
    !validBase64(sha512) ||
    !validBase64(signature) ||
    typeof releaseDate !== 'string' ||
    !Number.isFinite(Date.parse(releaseDate)) ||
    typeof releaseNotes !== 'string' ||
    releaseNotes.length > 4096
  )
    throw Error('Invalid release metadata')
  const info = { version, files: [{ url, size, sha512 }], releaseDate, releaseNotes }
  if (!verify(null, signaturePayload(info), key, Buffer.from(signature, 'base64')))
    throw Error('Invalid release signature')
  return info
}

export async function checksums(path) {
  const a = createHash('sha256')
  const b = createHash('sha512')
  let size = 0
  for await (const chunk of createReadStream(path)) {
    a.update(chunk)
    b.update(chunk)
    size += chunk.length
  }
  return { size, sha256: a.digest('hex'), sha512: b.digest('base64') }
}

export async function verifyInstaller(path, file) {
  const actual = await checksums(path)
  if (actual.size !== file.size || actual.sha512 !== file.sha512) throw Error('Installer mismatch')
}
