import { useRef, useState } from 'react'
import { Copy, FileCode2, FileDown, FileText, Image, Notebook, Share2 } from 'lucide-react'
import { strToU8, zipSync } from 'fflate'
import { Modal, ModalHeader, RenderNote } from './Controls'
import {
  assetUrl,
  folderOf,
  inLibrary,
  message,
  withImages,
  type Asset,
  type Library,
  type Note,
} from './model'
import { readURL } from './imports'
const safe = (s: string) =>
  s
    .replace(/[\\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^\.+|[. ]+$/g, '')
    .slice(0, 100) || '笔记'
async function bytes(a: Asset) {
  const r = await fetch(assetUrl(a))
  if (!r.ok) throw Error('缺少附件，请刷新后重试。')
  return r.blob()
}
function save(data: Blob | string, name: string) {
  const url = URL.createObjectURL(
    typeof data === 'string' ? new Blob([data], { type: 'text/plain;charset=utf-8' }) : data,
  )
  const a = document.createElement('a')
  a.download = name
  a.href = url
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
function markdown(n: Note) {
  return (
    '# ' +
    n.title +
    '\n\n' +
    withImages(n.content, n.extra.assets) +
    (n.extra.links.length ? '\n\n## 资料来源\n\n' + n.extra.links.map((l) => '- ' + l.url).join('\n') : '')
  )
}
async function exportedMD(n: Note) {
  let text = markdown(n)
  for (const a of n.extra.assets.filter((a) => a.mime.startsWith('image/')))
    text = text.replaceAll('(media-' + a.key + ')', '(' + (await readURL(await bytes(a))) + ')')
  return text
}
export async function exportAll(db: Library) {
  const files: Record<string, Uint8Array> = {}
  const notes = inLibrary(db)
  files['目录.json'] = strToU8(JSON.stringify({ notes, folders: db.folders }, null, 2))
  for (const n of notes) {
    let text = markdown(n)
    const path = folderOf(n, db).split('/').map(safe)
    for (const a of n.extra.assets) {
      const file = '附件/' + a.hash + '.' + a.mime.split('/')[1]
      if (!files[file]) files[file] = new Uint8Array(await (await bytes(a)).arrayBuffer())
      const target = '../'.repeat(path.length) + file
      if (a.mime.startsWith('image/')) text = text.replaceAll('(media-' + a.key + ')', '(' + target + ')')
      else text += '\n\n[' + a.name + '](' + target + ')'
    }
    files[[...path, safe(n.title) + '-' + n.id.slice(0, 8) + '.md'].join('/')] = strToU8(text)
  }
  save(new Blob([new Uint8Array(zipSync(files, { level: 1 }))]), 'IdeaBook.zip')
}
async function word(el: HTMLElement) {
  const { Document, Packer, Paragraph, ImageRun, TextRun, HeadingLevel } = await import('docx')
  const children = []
  for (const node of el.querySelectorAll<HTMLElement>('h1,h2,h3,h4,p,li,pre,tr,.refs a')) {
    if (node.matches('li') && node.querySelector('p')) continue
    const value = node.innerText.trim() + (node instanceof HTMLAnchorElement ? ' ' + node.href : '')
    const heading = (
      { H1: HeadingLevel.HEADING_1, H2: HeadingLevel.HEADING_2, H3: HeadingLevel.HEADING_3 } as Record<
        string,
        (typeof HeadingLevel)[keyof typeof HeadingLevel]
      >
    )[node.tagName]
    if (value)
      children.push(
        new Paragraph({ heading, spacing: { after: 180 }, children: [new TextRun({ text: value })] }),
      )
    for (const img of node.querySelectorAll('img')) {
      const width = Math.min(img.naturalWidth, 570),
        height = (img.naturalHeight * width) / img.naturalWidth
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      c.getContext('2d')!.drawImage(img, 0, 0)
      children.push(
        new Paragraph({
          children: [new ImageRun({ type: 'png', data: c.toDataURL(), transformation: { width, height } })],
        }),
      )
    }
  }
  return Packer.toBlob(new Document({ sections: [{ children }] }))
}
async function share(el: HTMLElement, n: Note, format: string) {
  const base = safe(n.title)
  if (format === 'md') return save(await exportedMD(n), base + '.md')
  if (format === 'txt') return navigator.clipboard.writeText(el.innerText)
  const target = el.cloneNode(true) as HTMLElement
  target.querySelectorAll('dialog,video,audio').forEach((x) => x.remove())
  for (const img of target.querySelectorAll('img')) {
    const r = await fetch(img.src)
    if (!r.ok) throw Error('无法读取图片。')
    img.src = await readURL(await r.blob())
  }
  if (format === 'html') {
    const css =
      'body{margin:50px auto;max-width:760px;padding:0 24px;color:#262535;font:16px/1.9 system-ui;overflow-wrap:anywhere}img{max-width:100%;display:block;margin:22px auto}small{display:block;text-align:center}a{color:#6653d8}section a{display:block}pre{white-space:pre-wrap}th,td{border:1px solid #ddd;padding:4px}table{border-collapse:collapse}'
    const title = document.createElement('title')
    title.textContent = n.title
    return save(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8">' +
        title.outerHTML +
        '<style>' +
        css +
        '</style>' +
        target.innerHTML +
        '</html>',
      base + '.html',
    )
  }
  el.parentElement!.append(target)
  try {
    await Promise.all(Array.from(target.querySelectorAll('img'), (img) => img.decode()))
    if (format === 'docx') return save(await word(target), base + '.docx')
    const { toCanvas } = await import('html-to-image')
    if (target.scrollHeight > 15000) throw Error('笔记过长，请使用打印另存为 PDF 或单文件网页。')
    const canvas = await toCanvas(target, { pixelRatio: 2, backgroundColor: '#fff', skipFonts: true })
    if (format === 'png')
      return save(
        await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('生成长图失败。')))),
        ),
        base + '.png',
      )
    const { jsPDF } = await import('jspdf')
    const pdf = new jsPDF({ unit: 'px', format: 'a4', hotfixes: ['px_scaling'] })
    const w = pdf.internal.pageSize.getWidth(),
      h = pdf.internal.pageSize.getHeight()
    const ratio = canvas.width / (w - 64),
      max = Math.floor((h - 100) * ratio)
    const ctx = canvas.getContext('2d')!
    const origin = target.getBoundingClientRect().top
    const pics = Array.from(target.querySelectorAll('img'), (img) => {
      const rect = img.getBoundingClientRect()
      return { top: Math.floor(2 * (rect.top - origin)), bottom: Math.ceil(2 * (rect.bottom - origin)) }
    })
    for (let y = 0; y < canvas.height; ) {
      let end = Math.min(y + max, canvas.height)
      const cut = pics.find((p) => p.top > y + 40 && p.top < end && p.bottom > end)
      if (cut) end = cut.top
      else if (end < canvas.height) {
        for (let r = end; r > end - 88; r -= 2) {
          if (ctx.getImageData(0, r, canvas.width, 1).data.every((v) => v > 246)) {
            end = r
            break
          }
        }
      }
      const page = document.createElement('canvas')
      page.width = canvas.width
      page.height = end - y
      page.getContext('2d')!.drawImage(canvas, 0, -y)
      if (y) pdf.addPage()
      pdf.addImage(page.toDataURL('image/jpeg', 0.94), 'JPEG', 32, 44, w - 64, page.height / ratio)
      pdf.setFontSize(9)
      pdf.setTextColor(130)
      pdf.text(String(pdf.getNumberOfPages()), w / 2, h - 24)
      y = end
    }
    save(pdf.output('blob'), base + '.pdf')
  } finally {
    target.remove()
  }
}
const options = [
  ['pdf', 'PDF 文档', FileDown],
  ['html', '单文件网页', FileCode2],
  ['md', 'Markdown', Notebook],
  ['docx', 'Word 文档', FileText],
  ['png', '导出长图', Image],
  ['txt', '复制正文', Copy],
] as const
export function Share({ n, close, toast }: { n: Note; close: () => void; toast: (s: string) => void }) {
  const [images, set] = useState(true),
    [links, sources] = useState(true),
    [thinking, think] = useState(true)
  const [err, error] = useState(''),
    [wait, busy] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const full = withImages(n.content, n.extra.assets)
  const visible = thinking
    ? full
    : full.replace(/^#{1,3} [^\n]*(个人思考|我的思考|分析与思考)[^\n]*\n[\s\S]*?(?=^#{1,2} |(?![\s\S]))/gm, '')
  const content = images ? visible : visible.replace(/!\[.*?\]\(media-[\w-]+\)/g, '')
  const note = {
    ...n,
    content,
    extra: {
      ...n.extra,
      record: '',
      assets: n.extra.assets.filter(
        (a) => images && a.mime.startsWith('image/') && content.includes('(media-' + a.key + ')'),
      ),
      links: links ? n.extra.links : [],
    },
  }
  async function send(kind: string) {
    busy(kind)
    error('')
    try {
      await share(ref.current!, note, kind)
      close()
      toast(kind === 'txt' ? '正文已复制' : '已生成分享文件')
    } catch (e) {
      error(message(e))
    } finally {
      busy('')
    }
  }
  return (
    <Modal label="分享笔记" close={close}>
      <ModalHeader close={close}>
        <Share2 />
        分享笔记
      </ModalHeader>
      <div className="body stack">
        <div className="line flex-wrap">
          <label>
            <input type="checkbox" checked={images} onChange={(e) => set(e.target.checked)} />
            图片
          </label>
          <label>
            <input type="checkbox" checked={links} onChange={(e) => sources(e.target.checked)} />
            来源列表
          </label>
          <label>
            <input type="checkbox" checked={thinking} onChange={(e) => think(e.target.checked)} />
            思考章节
          </label>
        </div>
        <small>不含原始记录、历史、关联笔记和原始音视频。思考章节按标题过滤，分享前请核对预览。</small>
        <div className="share-preview">
          <h2>{note.title}</h2>
          <RenderNote content={note.content} extra={note.extra} />
        </div>
        <div className="formats">
          {options.map(([kind, name, Icon]) => (
            <button className="secondary" disabled={!!wait} onClick={() => send(kind)} key={kind}>
              <Icon />
              {wait === kind ? '生成中…' : name}
            </button>
          ))}
        </div>
        {err && <p role="alert">{err}</p>}
        <div className="offscreen" aria-hidden="true">
          <div className="printed" ref={ref}>
            <h1>{note.title}</h1>
            <RenderNote content={note.content} extra={note.extra} />
          </div>
        </div>
      </div>
    </Modal>
  )
}
