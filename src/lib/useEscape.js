import { useEffect, useRef } from 'react'

// Open layers that sit on top of something, oldest first: Escape is for the newest.
const layers = []

/**
 * Runs `handler` on Escape while `active`. Layers that sit on top (a form over a
 * details panel, a menu or a question over a form) pass `onTop`: they hear the
 * key first and claim it, so one press closes one layer rather than all of them.
 */
export function useEscape(handler, active = true, onTop = false) {
  const saved = useRef(handler)
  useEffect(() => { saved.current = handler }, [handler])
  useEffect(() => {
    if (!active) return undefined
    const layer = {}
    if (onTop) layers.push(layer)
    function onKey(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (onTop) {
        if (layers[layers.length - 1] !== layer) return
        event.preventDefault()
      }
      saved.current?.(event)
    }
    document.addEventListener('keydown', onKey, onTop)
    return () => {
      document.removeEventListener('keydown', onKey, onTop)
      if (onTop) layers.splice(layers.indexOf(layer), 1)
    }
  }, [active, onTop])
}
