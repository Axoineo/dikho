import { useEffect, useRef, useState } from 'react'
import { SearchField } from '../../components/crm/CrmUi'
import { buildSlashInput, isSlashSearch, normalizeToken, SLASH_CHAIN, SLASH_PATH_HINT } from './vendorFilters'

/**
 * The vendor search. A "/" turns it into a chain of filters (see vendorFilters.js) with
 * suggestions for the step being typed. `slash` is the typed text resolved, or null;
 * `onPick(text)` takes a suggestion at once. "/" anywhere on the page starts one.
 */
export default function VendorSearch({ value, onChange, onPick, slash, ready }) {
  const input = useRef(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const step = slash?.tokens[slash.activeIndex]
  const needle = normalizeToken(step?.raw)
  const options = (step?.options || []).filter((option) => normalizeToken(option.label).includes(needle)).slice(0, 8)
  const showing = Boolean(step) && open && ready
  const current = Math.min(active, Math.max(0, options.length - 1))

  function change(text) {
    onChange(text)
    setActive(0)
    setOpen(true)
  }
  const pick = (option) => { onPick(buildSlashInput(slash, slash.activeIndex, option.label)); setActive(0); input.current?.focus() }

  useEffect(() => {
    function onKey(event) {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName) || document.querySelector('[aria-modal="true"]')) return
      event.preventDefault()
      const box = input.current
      if (!isSlashSearch(box.value)) onChange('/')
      setOpen(true)
      box.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onChange])

  function onKeyDown(event) {
    if (!showing) return
    if (event.key === 'Escape') {
      // Closes the suggestions, not the vendor open beside the list.
      event.preventDefault()
      setOpen(false)
    } else if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      setActive((current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
    } else if (options.length && (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey && step.raw))) {
      event.preventDefault()
      pick(options[current])
    }
  }

  return (
    <SearchField
      inputRef={input} value={value} onChange={change} label="Search vendors"
      placeholder="Search vendors, or type / to filter by place and media"
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown}
      role="combobox" aria-expanded={showing} aria-controls="vendor-slash-suggestions" aria-autocomplete="list"
      aria-activedescendant={showing && options.length ? `vendor-slash-${current}` : undefined}
    >
      {slash
        ? <span className="crm-search-mode">Filtering</span>
        : !value && <kbd className="crm-kbd" title={`Type / to filter by ${SLASH_PATH_HINT}`}>/</kbd>}
      {showing && (
        <div className="slash-suggestions" id="vendor-slash-suggestions" role="listbox" aria-label={`${step.dimension} suggestions`}>
          <div className="slash-suggestions-head">
            <span className="slash-suggestions-step">Step {slash.activeIndex + 1} of {SLASH_CHAIN.length} · {step.dimension}</span>
            <span className="slash-suggestions-path">{SLASH_PATH_HINT}</span>
          </div>
          {options.length === 0 && (
            <div className="search-select-empty">
              {step.options.length === 0 ? `No ${step.dimension.toLowerCase()} values yet` : `No ${step.dimension.toLowerCase()} matches “${step.raw}”`}
            </div>
          )}
          {options.map((option, index) => (
            <button type="button" key={option.value} id={`vendor-slash-${index}`} role="option" tabIndex={-1} aria-selected={index === current}
              className={`slash-suggestion ${index === current ? 'is-active' : ''}`} onMouseEnter={() => setActive(index)}
              // The focus stays in the box, or leaving it would close this first.
              onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)}>
              <span className="slash-suggestion-label">{option.label}</span>
              <span className="slash-suggestion-hint">↵</span>
            </button>
          ))}
        </div>
      )}
    </SearchField>
  )
}
