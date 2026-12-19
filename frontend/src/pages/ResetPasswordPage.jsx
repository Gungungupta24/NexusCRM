import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Alert, Button, Field, PasswordInput } from '../components/ui.jsx'
import { PasswordChecklist } from '../features/auth/PasswordChecklist.jsx'
import { resetPasswordSchema } from '../features/auth/schemas.js'
import { useResetPassword } from '../features/auth/session.js'
import { applyServerErrors } from '../lib/forms.js'

// The emailed link is /reset-password#token=...: the token sits in the URL fragment, which
// browsers never send to a server. Read it once, then remove it from the address bar/history.
const readToken = () => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? ''

export function ResetPasswordPage() {
  const [token] = useState(readToken)
  const navigate = useNavigate()
  const reset = useResetPassword()
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
  } = useForm({ resolver: zodResolver(resetPasswordSchema), defaultValues: { password: '', confirmPassword: '' } })
  const passwordValue = useWatch({ control, name: 'password' })

  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname)
  }, [])

  const onSubmit = ({ password }) =>
    reset.mutate(
      { token, password },
      {
        onSuccess: () => {
          toast.success('Password changed. Any other sessions were logged out.')
          navigate('/app', { replace: true })
        },
        onError: (error) => applyServerErrors(error, setError),
      },
    )

  const newLink = (
    <Link to="/forgot-password" className="font-medium text-indigo-600 hover:text-indigo-700">
      Request a new link
    </Link>
  )

  if (!token || reset.error?.code === 'INVALID_RESET_TOKEN') {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Reset link not valid</h1>
        <Alert className="mt-6">
          This link is invalid, expired or already used. Reset links work once, for 30 minutes.
        </Alert>
        <p className="mt-6 text-sm text-slate-600">{newLink}</p>
      </>
    )
  }

  const formError = reset.error && reset.error.code !== 'VALIDATION_ERROR' ? reset.error.message : null

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mt-1 text-sm text-slate-600">After the change, you'll be logged out on every other device.</p>

      <form noValidate onSubmit={handleSubmit(onSubmit)} className="mt-8 space-y-5">
        {formError && <Alert>{formError}</Alert>}
        <div>
          <Field label="New password" error={errors.password?.message}>
            {(a11y) => <PasswordInput autoComplete="new-password" autoFocus {...a11y} {...register('password')} />}
          </Field>
          <PasswordChecklist value={passwordValue} />
        </div>
        <Field label="Repeat new password" error={errors.confirmPassword?.message}>
          {(a11y) => <PasswordInput autoComplete="new-password" {...a11y} {...register('confirmPassword')} />}
        </Field>
        <Button type="submit" className="w-full" loading={reset.isPending}>
          Change password
        </Button>
      </form>
    </>
  )
}
