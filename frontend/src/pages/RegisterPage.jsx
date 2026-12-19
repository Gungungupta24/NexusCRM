import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useWatch } from 'react-hook-form'
import { Link, useSearchParams } from 'react-router'
import { Alert, Button, Field, Input, PasswordInput } from '../components/ui.jsx'
import { PasswordChecklist } from '../features/auth/PasswordChecklist.jsx'
import { registerSchema } from '../features/auth/schemas.js'
import { useRegister } from '../features/auth/session.js'
import { applyServerErrors } from '../lib/forms.js'
import { authLink } from '../lib/format.js'

export function RegisterPage() {
  const [params] = useSearchParams()
  const registration = useRegister()
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: '', email: params.get('email') ?? '', password: '' },
  })
  const passwordValue = useWatch({ control, name: 'password' })

  const onSubmit = (values) =>
    registration.mutate(values, {
      onError: (error) => {
        if (error.status === 409) setError('email', { type: 'server', message: error.message })
        else applyServerErrors(error, setError)
      },
    })

  const formError =
    registration.error && !['VALIDATION_ERROR', 'CONFLICT'].includes(registration.error.code)
      ? registration.error.message
      : null

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Create your account</h1>
      <p className="mt-1 text-sm text-slate-600">
        {params.get('next')?.startsWith('/invite/')
          ? 'Use the email address your invitation was sent to.'
          : 'Start with an account, then create your organization.'}
      </p>

      <form noValidate onSubmit={handleSubmit(onSubmit)} className="mt-8 space-y-5">
        {formError && <Alert>{formError}</Alert>}
        <Field label="Full name" error={errors.name?.message}>
          {(a11y) => <Input autoComplete="name" autoFocus {...a11y} {...register('name')} />}
        </Field>
        <Field label="Email" error={errors.email?.message}>
          {(a11y) => <Input type="email" autoComplete="email" {...a11y} {...register('email')} />}
        </Field>
        <div>
          <Field label="Password" error={errors.password?.message}>
            {(a11y) => <PasswordInput autoComplete="new-password" {...a11y} {...register('password')} />}
          </Field>
          <PasswordChecklist value={passwordValue} />
        </div>
        <Button type="submit" className="w-full" loading={registration.isPending}>
          Create account
        </Button>
      </form>

      <p className="mt-6 text-sm text-slate-600">
        Already have an account?{' '}
        <Link to={authLink('/login', params)} className="font-medium text-indigo-600 hover:text-indigo-700">
          Log in
        </Link>
      </p>
    </>
  )
}
