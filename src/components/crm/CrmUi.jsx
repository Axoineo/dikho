// Shared workspace patterns for the authenticated CRM. Styles live in crm.css.
import { useEffect, useId, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { pageIcon } from '../workspaceNavigation'
import { Icon } from '../Icon'
import { formatCount } from '../../lib/format'
import { useEscape } from '../../lib/useEscape'
import './crm.css'

/* ── Small helpers ─────────────────────────────────────────────────────── */

// Words that say what kind of company it is rather than which one.
const LEGAL_WORDS = new Set(['pvt', 'private', 'ltd', 'limited', 'llp', 'co', 'inc', 'the', 'and', '&', 'm/s'])

/** "Aarav Retail Group Pvt Ltd" → "AR" */
function initials(name) {
  const words = String(name || '')
    .replace(/\(.*?\)/g, ' ')
    .split(/[\s.,/-]+/)
    .filter((word) => word && !LEGAL_WORDS.has(word.toLowerCase()))
  if (words.length === 0) return '?'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[1][0]).toUpperCase()
}

/* ── Page frame ────────────────────────────────────────────────────────── */

export function PageHeader({ title, subtitle, children }) {
  const { pathname } = useLocation()
  const icon = pageIcon(pathname)
  return (
    <header className="crm-header">
      <div className="crm-heading">
        {icon && <span className="crm-module-icon"><Icon name={icon} size={23} /></span>}
        <div>
          <h1 className="crm-title">{title}</h1>
          {subtitle && <p className="crm-subtitle">{subtitle}</p>}
        </div>
      </div>
      {children && <div className="crm-header-actions">{children}</div>}
    </header>
  )
}

/** Related secondary actions. Keep primary and destructive commands outside. */
export function ActionTray({ label, children }) {
  return <div className="crm-action-tray" role="group" aria-label={label}>{children}</div>
}

/** Filters, selection and feedback stay above the scrolling records. */
export function RecordList({ tools, children }) {
  return (
    <section className="crm-card crm-records">
      <div className="crm-list-tools">{tools}</div>
      {children}
    </section>
  )
}

export function SearchField({ value, onChange, placeholder, label, inputRef, children, ...inputProps }) {
  return (
    <div className="crm-search">
      <Icon name="search" size={17} />
      <input
        ref={inputRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        spellCheck="false"
        {...inputProps}
      />
      {children}
      {value && (
        <button type="button" className="crm-icon-btn" onClick={() => onChange('')} aria-label="Clear search">
          <Icon name="close" size={15} />
        </button>
      )}
    </div>
  )
}

/** "42 clients", or "3 of 42 clients" when a search narrows the list. */
export function ResultCount({ shown, total, noun, plural, filtered }) {
  const word = (filtered ? shown : total) === 1 ? noun : (plural || `${noun}s`)
  if (filtered) return <span className="crm-count"><strong>{formatCount(shown)}</strong> matching {word}</span>
  return <span className="crm-count"><strong>{formatCount(total)}</strong> {word}</span>
}

export function Pagination({ page, totalPages, start, end, total, pageSize, pageSizes, onPage, onPageSize }) {
  const current = Math.min(page, totalPages)
  const numbers = [current - 2, current - 1, current, current + 1, current + 2].filter((n) => n >= 1 && n <= totalPages)
  return (
    <nav className="crm-pagination" aria-label="Pages">
      <span className="crm-pagination-summary">
        {total === 0 ? 'Nothing to show' : <>Showing <strong>{formatCount(start)}–{formatCount(end)}</strong> of {formatCount(total)}</>}
      </span>
      <div className="crm-pagination-controls">
        {pageSizes && onPageSize && (
          <select className="crm-page-size" value={pageSize} onChange={(event) => onPageSize(Number(event.target.value))} aria-label="Rows per page">
            {pageSizes.map((size) => <option key={size} value={size}>{size} per page</option>)}
          </select>
        )}
        <button type="button" className="crm-icon-btn crm-flip" onClick={() => onPage(current - 1)} disabled={current <= 1} aria-label="Previous page">
          <Icon name="chevron" size={16} />
        </button>
        {numbers.map((number) => (
          <button
            type="button"
            key={number}
            className={`crm-page-btn${number === current ? ' is-current' : ''}`}
            onClick={() => onPage(number)}
            aria-current={number === current ? 'page' : undefined}
          >
            {number}
          </button>
        ))}
        <button type="button" className="crm-icon-btn" onClick={() => onPage(current + 1)} disabled={current >= totalPages} aria-label="Next page">
          <Icon name="chevron" size={16} />
        </button>
      </div>
    </nav>
  )
}

/* ── Table pieces ──────────────────────────────────────────────────────── */

export function StatusPill({ tone = 'neutral', children }) {
  return <span className={`crm-status crm-status--${tone}`}><span>{children}</span></span>
}

export function Monogram({ name, large }) {
  return <span className={`crm-monogram${large ? ' crm-monogram--lg' : ''}`} aria-hidden="true">{initials(name)}</span>
}

/** Title line plus a quieter second line; either may be empty. */
export function Cell({ main, sub, strong, mono, title }) {
  return (
    <div className="crm-cell" title={title}>
      <span className={`crm-cell-main${strong ? ' is-strong' : ''}${mono ? ' crm-mono' : ''}${main ? '' : ' crm-empty-value'}`}>{main || '—'}</span>
      {sub !== undefined && <span className={`crm-cell-sub${mono ? ' crm-mono' : ''}`}>{sub || '—'}</span>}
    </div>
  )
}

/** The row's name: a real button, so a row opens from the keyboard too. */
export function RowTitle({ name, sub, onOpen, monogram = false }) {
  return (
    <div className="crm-entity">
      {monogram && <Monogram name={name} />}
      <div className="crm-cell">
        <button type="button" className="crm-row-link crm-cell-main is-strong" onClick={(event) => { event.stopPropagation(); onOpen() }} title={name || ''}>
          {name || '—'}
        </button>
        {sub !== undefined && <span className="crm-cell-sub" title={sub || ''}>{sub || '—'}</span>}
      </div>
    </div>
  )
}

/** Phone over email, each a link that does not also open the row. */
export function ContactCell({ phone, email }) {
  const stop = (event) => event.stopPropagation()
  return (
    <div className="crm-cell">
      {phone
        ? <a className="crm-cell-main crm-link crm-mono" href={`tel:${phone.replace(/\s+/g, '')}`} onClick={stop}>{phone}</a>
        : <span className="crm-cell-main crm-empty-value">—</span>}
      {email
        ? <a className="crm-cell-sub crm-link" href={`mailto:${email}`} onClick={stop} title={email}>{email}</a>
        : <span className="crm-cell-sub">—</span>}
    </div>
  )
}

export function RowChevron() {
  return <span className="crm-row-chevron"><Icon name="chevron" size={16} /></span>
}

export function SkeletonRows({ rows = 8, columns }) {
  return Array.from({ length: rows }).map((_, row) => (
    <tr key={`skeleton-${row}`} className="crm-skeleton-row">
      {Array.from({ length: columns }).map((__, cell) => (
        <td key={cell}>
          <span className="crm-skeleton" style={{ width: `${cell === 0 ? 70 : 45 + ((row + cell) % 4) * 10}%` }} />
          {cell < columns - 1 && <span className="crm-skeleton" style={{ width: `${30 + ((row * 3 + cell) % 3) * 10}%` }} />}
        </td>
      ))}
    </tr>
  ))
}

/**
 * A column header that sorts: A to Z, then Z to A, then back to the list's own
 * order. `sort` is { column, ascending }, or null for that own order.
 */
export function SortHeader({ column, sort, onSort, children, ...th }) {
  const on = sort?.column === column
  function next() {
    if (!on) onSort({ column, ascending: true })
    else onSort(sort.ascending ? { column, ascending: false } : null)
  }
  return (
    <th {...th} aria-sort={on ? (sort.ascending ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={`crm-sort${on ? ' is-on' : ''}${on && sort.ascending ? ' is-up' : ''}`} onClick={next}>
        {children}<Icon name="chevronDown" size={13} />
      </button>
    </th>
  )
}

/** The tick box of one row, or of the whole page when `some` are ticked. */
export function RowCheck({ checked, some = false, onChange, label }) {
  const ref = useRef(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = some && !checked }, [some, checked])
  return (
    // A click here ticks the row; it must not also open it.
    <label className="crm-row-check" onClick={(event) => event.stopPropagation()}>
      <input ref={ref} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} aria-label={label} />
    </label>
  )
}

/** On or off, at once: for a setting that saves by itself. */
export function Switch({ checked, onChange, label, disabled }) {
  return (
    <button type="button" role="switch" className="crm-switch" aria-checked={checked} aria-label={label} disabled={disabled}
      onClick={(event) => { event.stopPropagation(); onChange(!checked) }}>
      <span />
    </button>
  )
}

/** What can be done with the ticked rows. Takes the toolbar's place. */
export function BulkBar({ count, noun, onClear, children }) {
  return (
    <div className="crm-bulk" role="region" aria-label={`Selected ${noun}s`}>
      <strong>{formatCount(count)} {count === 1 ? noun : `${noun}s`} selected</strong>
      <button type="button" className="crm-btn crm-btn--ghost crm-btn--sm" onClick={onClear}>Clear</button>
      <div className="crm-bulk-actions">{children}</div>
    </div>
  )
}

/** One figure with its label, in a row of them: "Delivered 301". */
export function MetricTile({ label, value, hint, tone }) {
  return (
    <div className={`crm-metric${tone ? ` is-${tone}` : ''}`}>
      <span className="crm-metric-label">{label}</span>
      <span className="crm-metric-value">{value}</span>
      {hint && <span className="crm-metric-hint">{hint}</span>}
    </div>
  )
}

export function Metrics({ label, children }) {
  return <div className="crm-metrics" role="group" aria-label={label}>{children}</div>
}

/** A number shown as its last four digits until someone asks to see it. */
export function MaskedValue({ value, label }) {
  const [shown, setShown] = useState(false)
  const text = String(value ?? '')
  return (
    <span className="crm-masked">
      <span className="crm-mono">{shown || text.length <= 4 ? text : `•••• ${text.slice(-4)}`}</span>
      {text.length > 4 && (
        <button type="button" className="crm-masked-toggle" onClick={() => setShown((current) => !current)} aria-label={`${shown ? 'Hide' : 'Show'} ${label}`}>
          {shown ? 'Hide' : 'Show'}
        </button>
      )}
    </span>
  )
}

/** The specific error is displayed above the grid, in the list tools. */
export function ListLoadError({ onRetry }) {
  return (
    <EmptyState icon="alert" title="Records unavailable"
      action={<button type="button" className="crm-btn crm-btn--secondary" onClick={onRetry}><Icon name="retry" size={16} /> Try again</button>} />
  )
}

export function EmptyState({ icon = 'search', title, children, action }) {
  return (
    <div className="crm-empty">
      <span className="crm-empty-icon"><Icon name={icon} size={20} /></span>
      <p className="crm-empty-title">{title}</p>
      {children && <p className="crm-empty-copy">{children}</p>}
      {action}
    </div>
  )
}

/* ── Details panel ─────────────────────────────────────────────────────── */

export function DetailsPanel({ label, title, meta, monogram, actions, onClose, children }) {
  useEscape(onClose)
  return (
    <aside className="crm-panel" aria-label={label}>
      <div className="crm-panel-head">
        {monogram && <Monogram name={monogram} large />}
        <div className="crm-panel-heading">
          <h2 className="crm-panel-title">{title}</h2>
          {meta && <div className="crm-panel-meta">{meta}</div>}
        </div>
        {actions && <div className="crm-panel-actions">{actions}</div>}
        <button type="button" className="crm-icon-btn crm-panel-close" onClick={onClose} aria-label="Close details" title="Close (Esc)">
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="crm-panel-body">{children}</div>
    </aside>
  )
}

export function Section({ title, action, note, children }) {
  return (
    <section className="crm-section">
      {(title || action) && (
        <div className="crm-section-head">
          {title && <h3 className="crm-section-title">{title}</h3>}
          {action}
        </div>
      )}
      {note && <p className="crm-section-note">{note}</p>}
      {children}
    </section>
  )
}

/**
 * Label/value pairs. Empty values are left out so a sparse record reads as
 * short rather than as a column of dashes; `keep` forces a row to show.
 */
export function KeyValues({ items }) {
  const shown = items.filter((item) => item && (item.keep || (item.value !== null && item.value !== undefined && item.value !== '')))
  if (shown.length === 0) return <p className="crm-section-note">Nothing recorded yet.</p>
  return (
    <dl className="crm-kv">
      {shown.map((item) => (
        <div key={item.label} className={`crm-kv-item${item.wide ? ' is-wide' : ''}`}>
          <dt className="crm-kv-label">{item.label}</dt>
          <dd className={`crm-kv-value${item.mono ? ' crm-mono' : ''}`}>
            {item.href ? <a href={item.href}>{item.value}</a> : (item.value === null || item.value === undefined || item.value === '' ? '—' : item.value)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/* ── Forms ─────────────────────────────────────────────────────────────── */

/**
 * The modal every add/edit form sits in: a header, a scrolling body and a
 * footer that never scrolls away, so Save is always in reach. `finished` once
 * everything is saved and there is nothing left to cancel.
 */
export function FormModal({ title, subtitle, wide, onClose, onSubmit, busy, busyLabel = 'Saving…', submitDisabled, footerInfo, footerActions, submitLabel, children, error, errorTitle, finished }) {
  const bodyRef = useRef(null)
  useEscape(() => { if (!busy) onClose() }, true, true)

  // Land in the first field, and bring a new error into view.
  useEffect(() => {
    bodyRef.current?.querySelector('input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea')?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    if (error) bodyRef.current?.querySelector('.crm-form-error')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [error])

  return (
    <div className="crm-modal-backdrop" onMouseDown={() => { if (!busy) onClose() }}>
      <form
        className={`crm-modal${wide ? ' crm-modal--wide' : ''}`}
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={onSubmit}
        noValidate
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="crm-modal-head">
          <div>
            <h2 className="crm-modal-title">{title}</h2>
            {subtitle && <p className="crm-modal-subtitle">{subtitle}</p>}
          </div>
          <button type="button" className="crm-icon-btn" onClick={onClose} disabled={busy} aria-label="Close" title="Close (Esc)">
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="crm-modal-body" ref={bodyRef}>
          {error && (
            <div className="crm-form-error" role="alert">
              <Icon name="alert" size={17} />
              <div><strong>{errorTitle || 'Could not save'}</strong>{error}</div>
            </div>
          )}
          {children}
        </div>
        <div className="crm-modal-foot">
          {footerInfo && <div className="crm-modal-foot-info">{footerInfo}</div>}
          {!finished && <button type="button" className="crm-btn crm-btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>}
          {footerActions}
          <button type="submit" className="crm-btn crm-btn--primary" disabled={busy || submitDisabled}>{busy ? busyLabel : (submitLabel || 'Save')}</button>
        </div>
      </form>
    </div>
  )
}

/**
 * A short question over the page. Focus starts on the way out, so Enter never
 * confirms by accident. `children` explains; leave out `onConfirm` for a message
 * that only closes.
 */
export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = 'Cancel', danger, busy, busyLabel, error, onConfirm, onClose }) {
  const cancelRef = useRef(null)
  useEscape(() => { if (!busy) onClose() }, true, true)
  useEffect(() => { cancelRef.current?.focus() }, [])
  return (
    <div className="crm-modal-backdrop crm-modal-backdrop--small" onMouseDown={() => { if (!busy) onClose() }}>
      <div className="crm-modal crm-modal--small" onMouseDown={(event) => event.stopPropagation()} role="alertdialog" aria-modal="true" aria-label={title}>
        <div className="crm-confirm">
          <h2 className="crm-modal-title">{title}</h2>
          {children && <div className="crm-confirm-copy">{children}</div>}
          {error && <p className="crm-hint is-error" role="alert">{error}</p>}
        </div>
        <div className="crm-modal-foot">
          <button ref={cancelRef} type="button" className="crm-btn crm-btn--secondary" onClick={onClose} disabled={busy}>{cancelLabel}</button>
          {onConfirm && (
            <button type="button" className={`crm-btn ${danger ? 'crm-btn--danger' : 'crm-btn--primary'}`} onClick={onConfirm} disabled={busy}>
              {busy ? busyLabel || 'Working…' : confirmLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export function FormSection({ title, description, children }) {
  return (
    <section className="crm-form-section">
      {(title || description) && (
        <div className="crm-form-section-head">
          {title && <h3 className="crm-form-section-title">{title}</h3>}
          {description && <p className="crm-form-section-copy">{description}</p>}
        </div>
      )}
      {children}
    </section>
  )
}

export function Field({ label, htmlFor, required, optional, hint, hintTone, className = '', children }) {
  return (
    <div className={`crm-field ${className}`.trim()}>
      {label && (
        <label htmlFor={htmlFor}>
          {label}
          {required && <span className="crm-required" aria-hidden="true">*</span>}
          {optional && <span className="crm-optional">(optional)</span>}
        </label>
      )}
      {children}
      {hint && <span className={`crm-hint${hintTone ? ` is-${hintTone}` : ''}`}>{hint}</span>}
    </div>
  )
}

/** One control for every short single choice. */
export function Segmented({ value, options, onChange, label, block }) {
  return (
    <div className={`crm-segmented${block ? ' is-block' : ''}`} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          role="radio"
          aria-checked={value === option.value}
          className={value === option.value ? 'is-active' : ''}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function CheckToggle({ checked, onChange, children, disabled = false }) {
  return (
    <button type="button" className="crm-check" aria-pressed={checked} disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="crm-check-box">{checked && <Icon name="check" size={13} strokeWidth={2.6} />}</span>
      {children}
    </button>
  )
}

/**
 * "More details": rarely used fields, one click away and never lost. Pass
 * `open` and `onToggle` to control it from outside (a line item keeps its
 * own open state); otherwise it remembers itself.
 */
export function Disclosure({ label = 'More details', count, defaultOpen = false, open: controlled, onToggle, children }) {
  const [own, setOwn] = useState(defaultOpen)
  const open = controlled ?? own
  const id = useId()
  return (
    <div className="crm-disclosure">
      <button type="button" className="crm-disclosure-toggle" aria-expanded={open} aria-controls={id} onClick={() => (onToggle ? onToggle() : setOwn((value) => !value))}>
        {open ? 'Fewer details' : label}
        {!open && count ? <span className="crm-disclosure-count">· {count}</span> : null}
        <Icon name="chevronDown" size={15} />
      </button>
      {open && <div className="crm-disclosure-body" id={id}>{children}</div>}
    </div>
  )
}

/* ── Header extras ─────────────────────────────────────────────────────── */

/** A public link people can copy, behind a "Share" button. */
export function ShareLink({ title, description, path }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const ref = useRef(null)
  const url = `${window.location.origin}${path}`
  useEscape(() => setOpen(false), open, true)

  useEffect(() => {
    if (!open) return undefined
    function onDown(event) { if (ref.current && !ref.current.contains(event.target)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  function copy() {
    navigator.clipboard?.writeText(url).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    }, () => {})
  }

  return (
    <div ref={ref} className="crm-share">
      <button type="button" className="crm-btn crm-btn--secondary" onClick={() => { setOpen((value) => !value); setCopied(false) }} aria-expanded={open}>
        <Icon name="share" size={16} /> Share
      </button>
      {open && (
        <div className="crm-popover" role="dialog" aria-label={title}>
          <p className="crm-popover-title">{title}</p>
          <p className="crm-popover-copy">{description}</p>
          <div className="crm-popover-row">
            <input className="crm-input" readOnly value={url} onFocus={(event) => event.target.select()} aria-label="Link" />
            <button type="button" className="crm-btn crm-btn--primary" onClick={copy}>
              <Icon name={copied ? 'check' : 'copy'} size={15} /> {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** A short confirmation after a save. */
export function Toast({ message, onDone }) {
  // Held in a ref so a parent re-rendering with a fresh callback does not
  // restart the timer and keep the toast up for ever.
  const done = useRef(onDone)
  useEffect(() => { done.current = onDone }, [onDone])
  useEffect(() => {
    if (!message) return undefined
    const timer = setTimeout(() => done.current?.(), 2800)
    return () => clearTimeout(timer)
  }, [message])
  if (!message) return null
  return (
    <div className="crm-toast" role="status">
      <span className="crm-toast-icon"><Icon name="check" size={13} strokeWidth={2.6} /></span>
      {message}
    </div>
  )
}
