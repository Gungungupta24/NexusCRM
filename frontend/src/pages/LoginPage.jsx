import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useWatch } from 'react-hook-form'
import { Link, useSearchParams } from 'react-router'
import { Alert, Button, Field, Input, PasswordInput } from '../components/ui.jsx'
import { loginSchema } from '../features/auth/schemas.js'
import { useLogin } from '../features/auth/session.js'
import { applyServerErrors } from '../lib/forms.js'
import { authLink } from '../lib/format.js'

// Carries the typed email over, so it doesn't have to be entered twice.
const forgotLink = (email) => {
  const value = email?.trim()
  return value ? `/forgot-password?email=${encodeURIComponent(value)}` : '/forgot-password'
}

export function LoginPage() {
  const [params] = useSearchParams()
  const login = useLogin()
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: params.get('email') ?? '', password: '' },
  })
  const emailValue = useWatch({ control, name: 'email' })

  // On success the session refetches and the PublicOnly guard redirects to ?next= or /app.
  const onSubmit = (values) => login.mutate(values, { onError: (error) => applyServerErrors(error, setError) })
  const formError = login.error && login.error.code !== 'VALIDATION_ERROR' ? login.error.message : null

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Log in</h1>
      <p className="mt-1 text-sm text-slate-600">Welcome back. Enter your details to continue.</p>

      <form noValidate onSubmit={handleSubmit(onSubmit)} className="mt-8 space-y-5">
        {formError && <Alert>{formError}</Alert>}
        <Field label="Email" error={errors.email?.message}>
          {(a11y) => <Input type="email" autoComplete="email" autoFocus {...a11y} {...register('email')} />}
        </Field>
        <div>
          <Field label="Password" error={errors.password?.message}>
            {(a11y) => <PasswordInput autoComplete="current-password" {...a11y} {...register('password')} />}
          </Field>
          <div className="mt-1.5 text-right">
            <Link
              to={forgotLink(emailValue)}
              className="text-sm font-medium text-indigo-600 hover:text-indigo-700"
            >
              Forgot password?
            </Link>
          </div>
        </div>
        <Button type="submit" className="w-full" loading={login.isPending}>
          Log in
        </Button>
      </form>

      <p className="mt-6 text-sm text-slate-600">
        New to NexusCRM?{' '}
        <Link to={authLink('/register', params)} className="font-medium text-indigo-600 hover:text-indigo-700">
          Create an account
        </Link>
      </p>
    </>
  )
}
