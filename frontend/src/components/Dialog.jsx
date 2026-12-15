// Modal dialogs built on the native <dialog> element: the browser handles the focus trap,
// Escape, the backdrop and making the page behind it inert.
import { X } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import { Alert, Button } from './ui.jsx'

// Render it only while open: {open && <Dialog onClose={...}>...</Dialog>}
// The element marked with data-autofocus receives the initial focus.
export function Dialog({ title, onClose, children }) {
  const ref = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    dialog.querySelector('[data-autofocus]')?.focus()
    return () => dialog.close() // also gives focus back to the button that opened it
  }, [])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // "close" fires later; ignore it if the dialog is open again (StrictMode remounts effects).
      onClose={() => ref.current && !ref.current.open && onClose()}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/40"
    >
      <div className="flex items-center justify-between gap-4 border-b border-slate-100 px-5 py-4">
        <h2 id={titleId} className="font-semibold">
          {title}
        </h2>
        <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>
      <div className="p-5">{children}</div>
    </dialog>
  )
}

export function ConfirmDialog({ title, children, confirmLabel, variant = 'primary', mutation, onConfirm, onClose }) {
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="text-sm text-slate-600">{children}</div>
      {mutation.isError && <Alert className="mt-4">{mutation.error.message}</Alert>}
      <div className="mt-6 flex justify-end gap-2">
        <Button data-autofocus variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant={variant} loading={mutation.isPending} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  )
}
