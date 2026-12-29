import { useMemo, useState } from 'react'
import type { ChatSearchStep } from '../lib/chatHistory'
import { buildImageGalleries, type ChatImageGalleryItem } from '../lib/chatToolCards'
import './ChatImageGallery.css'

function GalleryTile({ item }: { item: ChatImageGalleryItem }) {
  const [failed, setFailed] = useState(false)
  const linkOnly = item.expired || failed
  const label = item.title || 'Picture'
  return (
    <li className={`chat-gallery-tile${linkOnly ? ' is-link-only' : ''}`}>
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer nofollow"
        referrerPolicy="no-referrer"
        title={`${label} — ${item.siteName}`}
      >
        {linkOnly ? (
          <span className="chat-gallery-fallback">
            <span className="chat-gallery-fallback-title">{label}</span>
            <span className="chat-gallery-fallback-cta">View on source ↗</span>
          </span>
        ) : (
          <img
            src={item.imageUrl}
            alt={label}
            loading="lazy"
            decoding="async"
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
          />
        )}
        <span className="chat-gallery-credit">{item.siteName}</span>
      </a>
    </li>
  )
}

/** Credited thumbnails from text image search. Expired links fall back to the source page. */
export function ChatImageGalleries({
  steps,
  createdAt,
}: {
  steps: ChatSearchStep[] | undefined
  createdAt?: number
}) {
  const galleries = useMemo(() => buildImageGalleries(steps, createdAt), [steps, createdAt])
  if (!galleries.length) return null
  return (
    <>
      {galleries.map((g) => (
        <section key={g.id} className="chat-gallery" aria-label={`Pictures: ${g.query}`}>
          <header className="chat-gallery-head">
            {g.items.length ? (
              <>
                Pictures for “{g.query}” <span>· from the web, select one to open its source</span>
              </>
            ) : (
              <>No pictures found for “{g.query}”.</>
            )}
          </header>
          {g.items.length ? (
            <ul className="chat-gallery-grid">
              {g.items.map((item) => (
                <GalleryTile key={item.imageUrl} item={item} />
              ))}
            </ul>
          ) : null}
        </section>
      ))}
    </>
  )
}
