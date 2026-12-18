import { Icon } from '../../components/Icon'

/** The filters in use: [{ key, label, value }], each with a cross. `children` come first. */
export default function FilterChips({ chips, onRemove, onClear, children }) {
  return (
    <div className="criteria-row">
      {children}
      {chips.map(({ key, label, value }) => (
        <span className="criteria-chip" key={key}>
          <span className="criteria-chip-key">{label}</span>
          <span className="criteria-chip-value">{value}</span>
          <button type="button" className="criteria-chip-remove" onClick={() => onRemove(key)} aria-label={`Remove the ${label} filter`}><Icon name="close" size={12} /></button>
        </span>
      ))}
      <button type="button" className="criteria-reset" onClick={onClear}>Clear all</button>
    </div>
  )
}
