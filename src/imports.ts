import { unzipSync } from 'fflate'
import { assetUrl, type Asset } from './model'
export const accept = {
  image: 'image/png,image/jpeg,image/gif,image/webp',
  doc: '.txt,.md,.markdown,.csv,.pdf,.docx,.pptx,.xlsx',
  media: '.mp4,.mov,.webm,.mkv,.mp3,.wav,.m4a,.ogg,.flac',
}
export const isMedia = (file: File) =>
  /^(video|audio)\//.test(file.type) || /\.(mp4|mov|webm|mkv|wav|m4a|flac|mp3|ogg)$/i.test(file.name)
export const readURL = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(new Error('文件读取失败。'))
    r.readAsDataURL(blob)
  })
export const makeAsset = (name: string, data: string): Asset => ({
  key: crypto.randomUUID().slice(0, 12),
  name: name.slice(0, 220),
  mime: data.split(';')[0].slice(5),
  data,
})
export async function forAI(a: Asset) {
  const img = new Image()
  img.src = assetUrl(a)
  await img.decode()
  const ratio = Math.min(1, 1550 / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.width * ratio))
  canvas.height = Math.max(1, Math.round(img.height * ratio))
  const c = canvas.getContext('2d')!
  c.fillStyle = '#fff'
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.drawImage(img, 0, 0, canvas.width, canvas.height)
  return { key: a.key, name: a.name, data: canvas.toDataURL('image/jpeg', 0.86) }
}
type Imported = { text: string; assets: Asset[]; warning?: string }
export async function readDocument(file: File): Promise<Imported> {
  if (file.size > 40 * 1024 * 1024) throw Error('图片和文档单个最大 40 MB。')
  if (/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
    const a = makeAsset(file.name, await readURL(file))
    const img = new Image()
    img.src = a.data!
    await img.decode()
    return { text: '', assets: [a] }
  }
  if (/\.(txt|md|markdown|csv)$/i.test(file.name)) return { text: await file.text(), assets: [] }
  const data = new Uint8Array(await file.arrayBuffer())
  if (/\.pdf$/i.test(file.name)) return pdf(data, file.name)
  if (!/\.(docx|pptx|xlsx)$/i.test(file.name))
    throw Error('请使用 PNG、JPG、WebP、GIF、PDF、Office 新格式、文本或音视频。')
  let size = 0
  const items = unzipSync(data, {
    filter: (f) => {
      if (
        !/^(word\/document\.xml|ppt\/slides\/slide\d+\.xml|xl\/(sharedStrings|worksheets\/sheet\d+)\.xml|(word|ppt|xl)\/media\/.+\.(?:png|jpe?g|webp|gif))$/i.test(
          f.name,
        )
      )
        return false
      size += f.originalSize
      if (size > 100 * 1024 * 1024) throw Error('文档解压后过大，请分段导入。')
      return true
    },
  })
  const xml = (name: string) =>
    new DOMParser().parseFromString(new TextDecoder().decode(items[name]), 'application/xml')
  const tags = (x: Document | Element, name: string) => Array.from(x.getElementsByTagNameNS('*', name))
  const strings = items['xl/sharedStrings.xml']
    ? tags(xml('xl/sharedStrings.xml'), 'si').map((x) => x.textContent)
    : []
  const chunks: string[] = [],
    assets: Asset[] = []
  let total = 0
  for (const name of Object.keys(items).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    if (name.includes('/media/')) {
      total++
      if (assets.length >= 16) continue
      const mime = 'image/' + name.split('.').pop()!.toLowerCase().replace('jpg', 'jpeg')
      assets.push(
        makeAsset(
          name.split('/').pop()!,
          await readURL(new Blob([new Uint8Array(items[name])], { type: mime })),
        ),
      )
    } else if (name !== 'xl/sharedStrings.xml') {
      const doc = xml(name)
      if (name.startsWith('xl/')) {
        chunks.push(
          '### 工作表 ' +
            (chunks.length + 1) +
            '\n' +
            tags(doc, 'row')
              .map((row) =>
                tags(row, 'c')
                  .map((cell) => {
                    const v = tags(cell, 'v')[0]?.textContent ?? cell.textContent ?? ''
                    return (
                      (cell.getAttribute('r') ?? '') +
                      ' ' +
                      (cell.getAttribute('t') === 's' ? strings[Number(v)] : v)
                    )
                  })
                  .join(' | '),
              )
              .join('\n'),
        )
      } else {
        const prefix = name.startsWith('ppt/') ? '### 第 ' + (chunks.length + 1) + ' 页\n' : ''
        chunks.push(
          prefix +
            tags(doc, 'p')
              .map((p) =>
                tags(p, 't')
                  .map((t) => t.textContent)
                  .join(''),
              )
              .filter(Boolean)
              .join('\n'),
        )
      }
    }
  }
  if (!chunks.length && !assets.length) throw Error('未提取到可读内容，请检查文件是否加密。')
  return {
    text: '## ' + file.name + '\n\n' + chunks.join('\n\n'),
    assets,
    warning: total > 16 ? '仅保留了前 16 张内嵌图片。' : undefined,
  }
}
async function pdf(data: Uint8Array, name: string): Promise<Imported> {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  const task = pdfjs.getDocument({ data, useSystemFonts: true })
  const chunks: string[] = [],
    assets: Asset[] = []
  let pages = 0
  try {
    const doc = await task.promise
    if (doc.numPages > 300) throw Error('PDF 超过 300 页，请分卷导入。')
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const { items } = await page.getTextContent()
      const text = items
        .map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : ''))
        .join('')
        .trim()
      const ops = await page.getOperatorList()
      const image =
        text.length < 20 ||
        ops.fnArray.some((n) => n === pdfjs.OPS.paintImageXObject || n === pdfjs.OPS.paintInlineImageXObject)
      if (image) {
        pages++
        if (assets.length < 16) {
          const canvas = document.createElement('canvas')
          const base = page.getViewport({ scale: 1 })
          const viewport = page.getViewport({ scale: 1400 / Math.max(base.width, base.height) })
          canvas.width = viewport.width
          canvas.height = viewport.height
          await page.render({ canvas, viewport }).promise
          assets.push(makeAsset(name + ' 第 ' + i + ' 页', canvas.toDataURL('image/jpeg', 0.87)))
        }
      }
      if (text) chunks.push('第 ' + i + ' 页\n' + text)
      page.cleanup()
    }
  } finally {
    await task.destroy()
  }
  return {
    text: '## ' + name + '\n\n' + chunks.join('\n\n'),
    assets,
    warning: pages > 16 ? '仅附加前 16 个图文或扫描页，其余页只提取文字。' : undefined,
  }
}
function time(t: number) {
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0')
}
export async function readMedia(
  file: File,
  asr: boolean,
  keep: boolean,
  signal: AbortSignal,
): Promise<Imported> {
  if (file.size > 250 * 1024 * 1024) throw Error('媒体文件过大，最多 250 MB。')
  const res = await fetch('/api/media?asr=' + (asr ? '1' : '0'), {
    method: 'POST',
    body: file,
    signal,
    headers: { 'Content-Type': 'application/octet-stream', 'X-IdeaBook': 'media' },
  })
  const info = await res.json()
  if (!res.ok) throw Error(info.error)
  const assets: Asset[] = info.frames.map((x: { time: number; data: string }) =>
    makeAsset(file.name + ' · ' + time(x.time), x.data),
  )
  if (keep) assets.push(makeAsset(file.name, await readURL(file)))
  const lines = info.transcript
    .map((x: { time: number; text: string }) => time(x.time) + ' ' + x.text)
    .join('\n')
  if (!assets.length && !lines) throw Error('没有可用画面或文字。请勾选保留原件或开启转写。')
  return {
    text: '## ' + file.name + '（' + time(info.duration) + '）\n\n' + lines,
    assets,
    warning: !asr && info.audio ? '未转写音轨，可手动补充语音内容。' : undefined,
  }
}
