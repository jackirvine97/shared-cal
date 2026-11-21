import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'

import { api, errorMessage } from '../lib/api'
import { cls } from '../lib/cls'
import { keys } from '../lib/queries'
import type { Attachment } from '../lib/types'
import { Icon } from './Icon'

const formatSize = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`

const isImage = (type: string) => /^image\/(png|jpe?g|gif|webp)$/.test(type)

interface Props {
  /** Set when editing an existing event: files upload straight away. */
  eventId?: number
  attachments: Attachment[]
  /** For a new event: files picked before it exists, uploaded after it's saved. */
  pending: File[]
  onPendingChange: (files: File[]) => void
}

export function Attachments({ eventId, attachments, pending, onPendingChange }: Props) {
  const qc = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)

  async function addFiles(files: File[]) {
    if (files.length === 0) return
    setError(null)
    if (eventId === undefined) {
      onPendingChange([...pending, ...files])
      return
    }
    setUploading((n) => n + files.length)
    for (const file of files) {
      try {
        await api.uploadAttachment(eventId, file)
      } catch (err) {
        setError(`${file.name}: ${errorMessage(err)}`)
      } finally {
        setUploading((n) => n - 1)
      }
    }
    await qc.invalidateQueries({ queryKey: keys.events })
  }

  async function remove(a: Attachment) {
    if (!window.confirm(`Remove “${a.filename}”?`)) return
    try {
      await api.deleteAttachment(a.id)
      await qc.invalidateQueries({ queryKey: keys.events })
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div
      className={cls('files', dragOver && 'files--drag')}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        void addFiles(Array.from(e.dataTransfer.files))
      }}
    >
      <span className="field__label">Files</span>
      {(attachments.length > 0 || pending.length > 0) && (
        <ul className="files__list">
          {attachments.map((a) => (
            <li key={a.id} className="file">
              {isImage(a.content_type) ? (
                <img className="file__thumb" src={api.attachmentUrl(a.id)} alt="" loading="lazy" />
              ) : (
                <span className="file__thumb file__thumb--icon">
                  <Icon name="paperclip" size={16} />
                </span>
              )}
              <a className="file__name" href={api.attachmentUrl(a.id)} target="_blank" rel="noreferrer">
                {a.filename}
              </a>
              <span className="muted file__size">{formatSize(a.size_bytes)}</span>
              <button
                type="button"
                className="icon-btn icon-btn--sm"
                onClick={() => void remove(a)}
                aria-label={`Remove ${a.filename}`}
              >
                <Icon name="x" size={16} />
              </button>
            </li>
          ))}
          {pending.map((f, i) => (
            <li key={`${f.name}-${i}`} className="file file--pending">
              <span className="file__thumb file__thumb--icon">
                <Icon name="paperclip" size={16} />
              </span>
              <span className="file__name">{f.name}</span>
              <span className="muted file__size">{formatSize(f.size)}</span>
              <button
                type="button"
                className="icon-btn icon-btn--sm"
                onClick={() => onPendingChange(pending.filter((_, j) => j !== i))}
                aria-label={`Remove ${f.name}`}
              >
                <Icon name="x" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="files__actions">
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => inputRef.current?.click()}
          disabled={uploading > 0}
        >
          <Icon name="paperclip" size={16} />
          {uploading > 0 ? 'Uploading…' : 'Attach files'}
        </button>
        <span className="hint">Tickets, photos, PDFs · up to 10 MB</span>
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
      {error && <p className="form-error">{error}</p>}
    </div>
  )
}
