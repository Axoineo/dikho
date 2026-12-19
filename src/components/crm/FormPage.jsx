// A form that is a page of its own: cards one under the other, and a bar with the
// buttons that stays at the bottom of the screen.
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from '../Icon'
import { ConfirmDialog, PageHeader } from './CrmUi'

/**
 * - `onSave(again)`: saves; `again` is true for "Save and new". Without `canRepeat`
 *   that button is left out.
 * - `dirty`: something typed is not saved yet, so leaving asks first.
 * - `readOnly`: everything can be read and nothing changed. `onDelete`: with a Delete button.
 * - `error`: what went wrong, under `errorTitle`; `problems`: how many fields need a change.
 * - `formRef`: for whoever has to find a field in it.
 * - `headerActions`: at the top right; `barActions`: more buttons beside Save.
 */
export default function FormPage({ className, title, subtitle, onBack, onSave, onDelete, canRepeat, readOnly, dirty, busy, error, errorTitle = 'Could not save', problems = 0, formRef, headerActions, barActions, children }) {
  const navigate = useNavigate()
  // Null, or where to once the changes are given up.
  const [leaving, setLeaving] = useState(null)
  const errorRef = useRef(null)
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, [error])
  // Closing the tab or reloading: the browser asks in its own words. A link of the menu
  // is asked about here; only the browser's own Back button is not.
  useEffect(() => {
    if (!dirty) return undefined
    const ask = (event) => event.preventDefault()
    function onLink(event) {
      const link = event.target.closest?.('a[href]')
      const elsewhere = event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
      if (!link || elsewhere || link.target || link.origin !== window.location.origin) return
      event.preventDefault()
      event.stopPropagation()
      setLeaving({ to: link.pathname + link.search })
    }
    window.addEventListener('beforeunload', ask)
    document.addEventListener('click', onLink, true)
    return () => {
      window.removeEventListener('beforeunload', ask)
      document.removeEventListener('click', onLink, true)
    }
  }, [dirty])

  return (
    <form ref={formRef} className={`crm-page crm-sheet${className ? ` ${className}` : ''}`} noValidate onSubmit={(event) => { event.preventDefault(); if (!busy && !readOnly) onSave(false) }} aria-label={title}>
      <PageHeader title={title} subtitle={subtitle}>{headerActions}</PageHeader>
      {error && (
        <div className="crm-note crm-note--danger" role="alert" ref={errorRef}>
          <Icon name="alert" size={17} />
          <div><strong>{errorTitle}.</strong> {error}</div>
        </div>
      )}
      <fieldset disabled={readOnly}>{children}</fieldset>
      <div className="crm-sheet-bar">
        {!readOnly && <button type="submit" className="crm-btn crm-btn--primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>}
        {canRepeat && <button type="button" className="crm-btn crm-btn--secondary" disabled={busy} onClick={() => onSave(true)}>Save and new</button>}
        {barActions}
        <button type="button" className="crm-btn crm-btn--secondary" disabled={busy} onClick={() => (dirty ? setLeaving({}) : onBack())}>Back</button>
        {onDelete && <button type="button" className="crm-btn crm-btn--secondary crm-sheet-delete" disabled={busy} onClick={onDelete}><Icon name="trash" size={16} /> Delete</button>}
        {problems > 0 && <span className="crm-hint is-error" role="alert">{problems === 1 ? 'One field needs a change.' : `${problems} fields need a change.`}</span>}
      </div>
      {leaving && (
        <ConfirmDialog title="Discard your changes?" cancelLabel="Keep editing" confirmLabel="Discard" onConfirm={() => (leaving.to ? navigate(leaving.to) : onBack())} onClose={() => setLeaving(null)}>
          <p>What you changed in this form is not saved yet.</p>
        </ConfirmDialog>
      )}
    </form>
  )
}

/** What stands in its place until there is something to show: `error`, or that it is loading. */
export function FormLoading({ title, error, onRetry, onBack }) {
  return (
    <div className="crm-page">
      <PageHeader title={title} subtitle={error ? null : 'Loading…'} />
      {error && (
        <div className="crm-note crm-note--danger" role="alert">
          <Icon name="alert" size={17} />
          <div><strong>Could not open the form.</strong> {error}</div>
        </div>
      )}
      {error && (
        <div className="crm-header-actions">
          <button type="button" className="crm-btn crm-btn--secondary" onClick={onRetry}>Try again</button>
          <button type="button" className="crm-btn crm-btn--secondary" onClick={onBack}>Back</button>
        </div>
      )}
    </div>
  )
}

export function FormCard({ title, icon, headingRef, children }) {
  return (
    <section className="crm-card crm-sheet-card">
      {title && <h2 className="crm-form-section-title" ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
        {icon && <Icon name={icon} size={17} />}{title}
      </h2>}
      {children}
    </section>
  )
}
