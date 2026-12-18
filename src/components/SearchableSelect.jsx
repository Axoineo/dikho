import { useEffect, useId, useRef, useState } from 'react'
import { Icon } from './Icon'
import { useEscape } from '../lib/useEscape'

// A long list (countries, the cities of a large state) is cut here and says so.
const MAX_SHOWN = 150

/**
 * A dropdown with a search box. From the keyboard: type to narrow, the arrows
 * move, Enter picks, Escape closes the menu and nothing under it.
 */
export function SearchableSelect({ label, value, onChange, options, placeholder, disabled = false, required = false, searchPlaceholder = 'Search...', hasError = false, error = false, labelHidden = false }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const containerRef = useRef(null)
  const triggerRef = useRef(null)
  const optionsRef = useRef(null)
  const id = useId()

  useEffect(() => {
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const selected = options.find((item) => item.value === value)
  const wanted = query.trim().toLowerCase()
  const starts = (item) => item.label.toLowerCase().startsWith(wanted)
  const matching = options.filter((item) => item.label.toLowerCase().includes(wanted))
  // Enter picks the first, so "sura" has to offer Surat before Dhansura.
  const found = wanted ? [...matching.filter(starts), ...matching.filter((item) => !starts(item))] : matching
  const filtered = found.slice(0, MAX_SHOWN)

  // Back to the control it belongs to, so Tab goes on from there.
  function close() {
    setOpen(false)
    setQuery('')
    triggerRef.current?.focus()
  }
  useEscape(close, open, true)

  function toggle() {
    if (disabled) return
    if (!open) setActive(Math.max(0, filtered.findIndex((item) => item.value === value)))
    setOpen(!open)
  }

  function choose(item) {
    onChange(item.value)
    close()
  }

  function handleKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!filtered.length) return
      setActive((current) => (current + (event.key === 'ArrowDown' ? 1 : -1) + filtered.length) % filtered.length)
    } else if (event.key === 'Enter') {
      // Picks; it must not submit the form this sits in.
      event.preventDefault()
      if (filtered[active]) choose(filtered[active])
    } else if (event.key === 'Tab') {
      setOpen(false)
    }
  }

  useEffect(() => {
    if (open) optionsRef.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  return (
    <div ref={containerRef} className={`search-select-wrap ${open ? 'is-open' : ''} ${hasError ? 'has-error' : ''}`}>
      <label id={`${id}-label`} className={labelHidden ? 'crm-sr-only' : undefined} onClick={() => triggerRef.current?.focus()}>
        {label}
        {required && <span style={{ color: '#e53e3e' }}> *</span>}
      </label>
      <button
        ref={triggerRef}
        type="button"
        name={label.toLowerCase().includes('state') ? 'state' : label.toLowerCase().includes('city') ? 'city' : label.toLowerCase().includes('country') ? 'country_code' : ''}
        className={`search-select-trigger ${open ? 'open' : ''}`}
        onClick={toggle}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${id}-label ${id}-value`}
      >
        <span id={`${id}-value`} className={selected || value ? '' : 'search-select-placeholder'}>{selected ? selected.label : (value || placeholder)}</span>
        <Icon name="chevronDown" size={16} />
      </button>
      {open && (
        <div className="search-select-menu">
          <div className="search-select-search">
            <Icon name="search" size={15} />
            <input autoFocus value={query} onChange={(e) => { setQuery(e.target.value); setActive(0) }} onKeyDown={handleKeyDown} placeholder={searchPlaceholder} name="search-dropdown" autoComplete="new-password"
              role="combobox" aria-label={label} aria-expanded="true" aria-controls={`${id}-options`} aria-activedescendant={filtered[active] ? `${id}-${active}` : undefined} />
          </div>
          <div className="search-select-options" id={`${id}-options`} role="listbox" aria-label={label} ref={optionsRef}>
            {filtered.length === 0 ? (
              <div className="search-select-empty">No matches found</div>
            ) : (
              filtered.map((item, index) => (
                <div key={item.value} id={`${id}-${index}`} role="option" aria-selected={item.value === value}
                  className={`search-select-option ${item.value === value ? 'selected' : ''} ${index === active ? 'is-active' : ''}`} onClick={() => choose(item)}>
                  {item.label}
                  {item.value === value && <Icon name="check" size={14} className="check-icon" />}
                </div>
              ))
            )}
            {found.length > MAX_SHOWN && <div className="search-select-empty">Type to find the other {found.length - MAX_SHOWN}.</div>}
          </div>
        </div>
      )}
      {error && <div className="pvf-field-error">Please complete this required field.</div>}
    </div>
  )
}
