// Small shared UI building blocks (Tailwind only, no component library).
import { AlertCircle, CheckCircle2, Eye, EyeOff, Info, Loader2 } from 'lucide-react'
import { useId, useState } from 'react'
import { initials } from '../lib/format.js'

const cx = (...classes) => classes.filter(Boolean).join(' ')

const BUTTON_VARIANTS = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-indigo-600',
  secondary: 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus-visible:outline-indigo-600',
  danger: 'bg-red-600 text-white hover:bg-red-700 focus-visible:outline-red-600',
  ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-indigo-600',
}

const BUTTON_SIZES = {
  sm: 'h-8 gap-1.5 px-3 text-sm',
  md: 'h-10 gap-2 px-4 text-sm',
}

export function Button({ variant = 'primary', size = 'md', loading = false, className, children, disabled, type = 'button', ...props }) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex items-center justify-center rounded-lg font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
      {...props}
    >
      {loading && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
      {children}
    </button>
  )
}

// Label + control + error message, wired up for screen readers.
export function Field({ label, error, hint, children }) {
  const id = useId()
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <div className="mt-1.5">{children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': describedBy })}</div>
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-sm text-red-600">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-slate-500">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

const controlClass =
  'block w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none aria-invalid:border-red-500 aria-invalid:focus:ring-red-500/20 disabled:bg-slate-50 disabled:text-slate-500'

// React 19 passes `ref` as a normal prop, so react-hook-form's register() works directly.
export function Input({ className, ...props }) {
  return <input className={cx(controlClass, 'h-10', className)} {...props} />
}

// Password field with a show/hide button and a Caps Lock warning (a common cause of
// "wrong password"). Works with register() like Input.
export function PasswordInput({ className, onKeyDown, onKeyUp, onBlur, ...props }) {
  const [visible, setVisible] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const checkCapsLock = (event) => setCapsLock(event.getModifierState?.('CapsLock') ?? false)
  return (
    <>
      <div className="relative">
        <input
          {...props}
          type={visible ? 'text' : 'password'}
          className={cx(controlClass, 'h-10 pr-10', className)}
          onKeyDown={(event) => {
            checkCapsLock(event)
            onKeyDown?.(event)
          }}
          onKeyUp={(event) => {
            checkCapsLock(event)
            onKeyUp?.(event)
          }}
          onBlur={(event) => {
            setCapsLock(false)
            onBlur?.(event)
          }}
        />
        <button
          type="button"
          onClick={() => setVisible((value) => !value)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-lg text-slate-500 hover:text-slate-700 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-600"
        >
          {visible ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
        </button>
      </div>
      <p role="status" className="text-xs text-amber-700 not-empty:mt-1.5">
        {capsLock ? 'Caps Lock is on' : ''}
      </p>
    </>
  )
}

export function Textarea({ className, ...props }) {
  return <textarea className={cx(controlClass, 'py-2', className)} {...props} />
}

export function Select({ className, children, ...props }) {
  return (
    <select className={cx(controlClass, 'h-10 pr-8', className)} {...props}>
      {children}
    </select>
  )
}

const ALERT_STYLES = {
  error: { box: 'border-red-200 bg-red-50 text-red-800', Icon: AlertCircle },
  success: { box: 'border-emerald-200 bg-emerald-50 text-emerald-800', Icon: CheckCircle2 },
  info: { box: 'border-indigo-200 bg-indigo-50 text-indigo-800', Icon: Info },
}

export function Alert({ tone = 'error', title, children, className }) {
  const { box, Icon } = ALERT_STYLES[tone]
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-lg border p-3 text-sm', box, className)}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={title ? 'mt-0.5' : undefined}>{children}</div>}
      </div>
    </div>
  )
}

const BADGE_TONES = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
}

export function Badge({ tone = 'neutral', className, children }) {
  return (
    <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', BADGE_TONES[tone], className)}>
      {children}
    </span>
  )
}

export function Spinner({ label = 'Loading', className }) {
  return (
    <span role="status" className={cx('inline-flex items-center gap-2 text-sm text-slate-500', className)}>
      <Loader2 aria-hidden="true" className="size-4 animate-spin" />
      {label}
    </span>
  )
}

export function FullPageSpinner() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Spinner />
    </div>
  )
}

export function Card({ className, children }) {
  return <section className={cx('rounded-xl border border-slate-200 bg-white shadow-xs', className)}>{children}</section>
}

export function Logo({ className }) {
  return (
    <span className={cx('inline-flex items-center gap-2 font-semibold tracking-tight text-slate-900', className)}>
      <span aria-hidden="true" className="grid size-7 place-items-center rounded-lg bg-indigo-600 text-sm font-bold text-white">
        N
      </span>
      NexusCRM
    </span>
  )
}

export function Avatar({ name, className }) {
  return (
    <span aria-hidden="true" className={cx('grid size-8 shrink-0 place-items-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700', className)}>
      {initials(name ?? '')}
    </span>
  )
}
