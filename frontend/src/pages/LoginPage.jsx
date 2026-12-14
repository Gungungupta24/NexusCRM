import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { Link, useSearchParams } from 'react-router'
import { Alert, Button, Field, Input } from '../components/ui.jsx'
import { loginSchema } from '../features/auth/schemas.js'
import { useLogin } from '../features/auth/session.js'
import { applyServerErrors } from '../lib/forms.js'
import { authLink } from '../lib/format.js'

export function LoginPage() {
  const [params] = useSearchParams()
  const login = useLogin()
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: params.get('email') ?? '', password: '' },
  })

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
        <Field label="Password" error={errors.password?.message}>
          {(a11y) => <Input type="password" autoComplete="current-password" {...a11y} {...register('password')} />}
        </Field>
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
