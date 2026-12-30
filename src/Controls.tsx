import { useEffect, useRef, type ReactNode } from 'react'
import { Folder as FolderIcon, X } from 'lucide-react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import { assetUrl, withImages, type Extra } from './model'

export function Modal({
  children,
  close,
  label,
  size = '',
}: {
  children: ReactNode
  close: () => void
  label: string
  size?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const focus = dialog.querySelector<HTMLElement>('[data-focus]')
    focus?.focus()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={size}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.currentTarget !== e.target) return
        const rect = e.currentTarget.getBoundingClientRect()
        if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)
          close()
      }}
    >
      {children}
    </dialog>
  )
}

export function ModalHeader({ children, close }: { children: ReactNode; close: () => void }) {
  return (
    <header className="modal-head">
      <h2>{children}</h2>
      <button type="button" className="icon" aria-label="关闭" onClick={close}>
        <X />
      </button>
    </header>
  )
}

export function FolderGlyph({ color = 0, size = 18 }: { color?: number; size?: number }) {
  return <FolderIcon size={size} className={'folder-icon color-' + color} strokeWidth={1.8} />
}

export function RenderNote({ content, extra }: { content: string; extra?: Extra }) {
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[gfm]}
        skipHtml
        components={{
          img: ({ src, alt }) => {
            const a = extra?.assets.find((x) => 'media-' + x.key === src && x.mime.startsWith('image/'))
            return a ? (
              <span className="inline-pic">
                <img
                  src={assetUrl(a)}
                  alt={alt || a.name}
                  onClick={(e) => {
                    const dialog = e.currentTarget.parentElement?.querySelector('dialog')
                    dialog?.showModal()
                  }}
                />
                <small>{alt || a.name}</small>
                <dialog className="zoom" onClick={(e) => e.currentTarget.close()}>
                  <img src={assetUrl(a)} alt={alt} />
                </dialog>
              </span>
            ) : (
              <span>{alt}</span>
            )
          },
          a: ({ href, children }) =>
            /^https?:\/\//i.test(href ?? '') ? (
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
        }}
      >
        {extra ? withImages(content, extra.assets) : content}
      </Markdown>
      {extra?.assets
        .filter((a) => !a.mime.startsWith('image/'))
        .map((a) =>
          a.data ? (
            <p key={a.key}>待保存的原件 · {a.name}</p>
          ) : a.mime.startsWith('video/') ? (
            <video key={a.key} controls preload="metadata" src={assetUrl(a)} />
          ) : (
            <audio key={a.key} controls preload="metadata" src={assetUrl(a)} />
          ),
        )}
      {!!extra?.links.length && (
        <section className="refs">
          <h3>资料来源</h3>
          {extra.links.map((l, i) => (
            <a key={i} href={l.url} rel="noreferrer" target="_blank">
              [{i + 1}] {l.title || l.url}
            </a>
          ))}
        </section>
      )}
    </div>
  )
}
