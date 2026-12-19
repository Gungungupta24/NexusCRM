import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { Link, useSearchParams } from 'react-router'
import { Alert, Button, Field, Input } from '../components/ui.jsx'
import { forgotPasswordSchema } from '../features/auth/schemas.js'
import { useRequestPasswordReset } from '../features/auth/session.js'
import { applyServerErrors } from '../lib/forms.js'

export function ForgotPasswordPage() {
  const [params] = useSearchParams()
  const resetRequest = useRequestPasswordReset()
  const {
    register,
    handleSubmit,
    setError,
    getValues,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: params.get('email') ?? '' },
  })

  const onSubmit = (values) => resetRequest.mutate(values, { onError: (error) => applyServerErrors(error, setError) })
  const formError = resetRequest.error && resetRequest.error.code !== 'VALIDATION_ERROR' ? resetRequest.error.message : null
  const loginLink = (
    <Link to="/login" className="font-medium text-indigo-600 hover:text-indigo-700">
      Back to log in
    </Link>
  )

  if (resetRequest.isSuccess) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Check your email</h1>
        <Alert tone="success" className="mt-6">
          If an account exists for <strong className="break-all">{getValues('email')}</strong>, we've sent it a link to
          choose a new password. The link works once, for 30 minutes. Check your spam folder if it doesn't arrive.
        </Alert>
        <p className="mt-6 text-sm text-slate-600">{loginLink}</p>
      </>
    )
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Forgot your password?</h1>
      <p className="mt-1 text-sm text-slate-600">Enter your account's email and we'll send you a link to reset it.</p>

      <form noValidate onSubmit={handleSubmit(onSubmit)} className="mt-8 space-y-5">
        {formError && <Alert>{formError}</Alert>}
        <Field label="Email" error={errors.email?.message}>
          {(a11y) => <Input type="email" autoComplete="email" autoFocus {...a11y} {...register('email')} />}
        </Field>
        <Button type="submit" className="w-full" loading={resetRequest.isPending}>
          Send reset link
        </Button>
      </form>

      <p className="mt-6 text-sm text-slate-600">{loginLink}</p>
    </>
  )
}
