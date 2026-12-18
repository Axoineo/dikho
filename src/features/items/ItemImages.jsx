import { useEffect, useMemo, useRef, useState } from 'react'
import { MAX_MORE_IMAGES } from '../../lib/itemRecord'
import { Icon } from '../../components/Icon'
import { documentLink } from '../parties/partyDocuments'

const TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 10 * 1024 * 1024

/**
 * The main image and up to four more: those kept (`saved`) and those sent when the form
 * is saved (`files`: [{ key, file, isMain }]). A new main image replaces the one there:
 * onAdd(files, the saved row it replaces).
 */
export default function ItemImages({ saved, files, readOnly, onAdd, onRemoveFile, onRemoveSaved }) {
  const [problem, setProblem] = useState('')
  const inputs = { main: useRef(null), more: useRef(null) }
  const main = saved.find((row) => row.is_main)
  const newMain = files.find((one) => one.isMain)
  const more = [...saved.filter((row) => !row.is_main), ...files.filter((one) => !one.isMain)]

  function add(list, isMain) {
    const chosen = [...(list || [])]
    const good = chosen.filter((file) => TYPES.includes(file.type) && file.size > 0 && file.size <= MAX_BYTES)
    const room = isMain ? 1 : MAX_MORE_IMAGES - more.length
    const refused = chosen.filter((file) => !good.includes(file)).map((file) => file.name)
    setProblem(refused.length ? `${refused.join(', ')}: use a JPG, PNG or WEBP image of up to 10 MB.` : good.length > room ? `An item can have ${MAX_MORE_IMAGES} more images.` : '')
    if (good.length && room > 0) onAdd(good.slice(0, room).map((file) => ({ key: crypto.randomUUID(), file, isMain })), isMain ? main : null)
  }

  const tile = (one) => (one.file
    ? <FileTile key={one.key} file={one.file} isMain={one.isMain} onRemove={() => onRemoveFile(one.key)} />
    : <SavedTile key={one.id} row={one} onRemove={readOnly ? null : () => onRemoveSaved(one)} />)
  const button = (which, label) => (
    <>
      <input ref={inputs[which]} type="file" accept=".jpg,.jpeg,.png,.webp" multiple={which === 'more'} hidden aria-label={label} onChange={(event) => { add(event.target.files, which === 'main'); event.target.value = '' }} />
      <button type="button" className="crm-btn crm-btn--secondary" onClick={() => inputs[which].current?.click()}><Icon name="upload" size={16} /> {label}</button>
    </>
  )

  return (
    <>
      {(main || newMain || more.length > 0) && (
        <div className="crm-images">
          {(newMain || main) && tile(newMain || main)}
          {more.map(tile)}
        </div>
      )}
      {readOnly ? !main && !more.length && <p className="crm-section-note">No images.</p> : (
        <div className="crm-form-add">
          {button('main', main || newMain ? 'Replace main image' : 'Main image')}
          {more.length < MAX_MORE_IMAGES && button('more', 'More images')}
        </div>
      )}
      {problem && <p className="crm-hint is-error" role="alert">{problem}</p>}
    </>
  )
}

function FileTile({ file, ...tile }) {
  const url = useMemo(() => URL.createObjectURL(file), [file])
  useEffect(() => () => URL.revokeObjectURL(url), [url])
  return <Tile name={file.name} url={url} note="Added when you save" {...tile} />
}

function SavedTile({ row, onRemove }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let cancelled = false
    documentLink(row).then((link) => { if (!cancelled) setUrl(link) }).catch((problem) => console.warn('No image:', problem.message))
    return () => { cancelled = true }
  }, [row])
  return <Tile name={row.file_name} url={url} isMain={row.is_main} onRemove={onRemove} />
}

function Tile({ name, url, isMain, note, onRemove }) {
  return (
    <figure className="crm-image">
      {url ? <img src={url} alt={name} /> : <span className="crm-image-none"><Icon name="file" size={20} /></span>}
      <figcaption title={name}>{isMain ? 'Main image' : name}{note && <small>{note}</small>}</figcaption>
      {onRemove && <button type="button" className="crm-icon-btn" onClick={onRemove} aria-label={`Remove ${name}`} title="Remove"><Icon name="trash" size={16} /></button>}
    </figure>
  )
}
