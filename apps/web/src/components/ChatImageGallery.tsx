import { useEffect, useMemo, useState } from 'react'
import type { ChatSearchStep } from '../lib/chatHistory'
import {
  GALLERY_LOAD_ATTEMPTS,
  buildImageGalleries,
  galleryRetryDelayMs,
  type ChatImageGallery,
  type ChatImageGalleryItem,
} from '../lib/chatToolCards'
import './ChatImageGallery.css'

const SHOWN = 8
const FALLBACKS_SHOWN = 4

function GalleryTile({
  item,
  linkOnly,
  onFail,
}: {
  item: ChatImageGalleryItem
  linkOnly: boolean
  onFail: () => void
}) {
  const [attempt, setAttempt] = useState(0)
  const [waiting, setWaiting] = useState(false)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (!waiting) return
    const t = window.setTimeout(() => {
      setWaiting(false)
      setAttempt((n) => n + 1)
    }, galleryRetryDelayMs(attempt))
    return () => window.clearTimeout(t)
  }, [waiting, attempt])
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
        ) : waiting ? (
          <span className="chat-gallery-pending" />
        ) : (
          <img
            key={attempt}
            src={item.imageUrl}
            alt={loaded ? label : ''}
            className={loaded ? 'is-loaded' : undefined}
            loading="lazy"
            decoding="async"
            draggable={false}
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(true)}
            onError={() => (attempt + 1 < GALLERY_LOAD_ATTEMPTS ? setWaiting(true) : onFail())}
          />
        )}
        <span className="chat-gallery-credit">{item.siteName}</span>
      </a>
    </li>
  )
}

function Gallery({ gallery: g }: { gallery: ChatImageGallery }) {
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set())
  const expires = g.items.some((i) => i.expired)
  const working = g.items.filter((i) => !i.expired && !failed.has(i.imageUrl))
  const linkOnly = working.length === 0
  // Spare results move up as misses drop out.
  const shown = linkOnly ? g.items.slice(0, expires ? SHOWN : FALLBACKS_SHOWN) : working.slice(0, SHOWN)
  return (
    <section className="chat-gallery" aria-label={`Pictures: ${g.query}`}>
      <header className="chat-gallery-head">
        {g.items.length ? (
          <>
            Pictures for “{g.query}”{' '}
            <span>
              {linkOnly
                ? expires
                  ? '· previews expired, open a source to see the picture'
                  : '· previews unavailable, open a source to see the picture'
                : '· from the web, select one to open its source'}
            </span>
          </>
        ) : (
          <>No pictures found for “{g.query}”.</>
        )}
      </header>
      {shown.length ? (
        <ul className="chat-gallery-grid">
          {shown.map((item) => (
            <GalleryTile
              key={item.imageUrl || item.url}
              item={item}
              linkOnly={linkOnly}
              onFail={() => setFailed((prev) => new Set(prev).add(item.imageUrl))}
            />
          ))}
        </ul>
      ) : null}
    </section>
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
        <Gallery key={g.id} gallery={g} />
      ))}
    </>
  )
}
