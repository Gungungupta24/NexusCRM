import { useEffect, useRef } from 'react'

// For menus and panels: closes on a click outside or on Escape. Put the returned ref on the
// element that contains both the button and the panel.
export function useDismiss(open, close) {
  const containerRef = useRef(null)
  const closeRef = useRef(close)
  useEffect(() => {
    closeRef.current = close
  })

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (!containerRef.current?.contains(event.target)) closeRef.current()
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') closeRef.current()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return containerRef
}
