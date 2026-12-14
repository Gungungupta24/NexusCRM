// Organization setup: the creator becomes its ADMIN and it starts on the Free plan.
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { Alert, Button, Card, Field, Input, Textarea } from '../components/ui.jsx'
import { useSession } from '../features/auth/session.js'
import { organizationSchema, useCreateOrganization } from '../features/organizations/organizations.js'
import { applyServerErrors } from '../lib/forms.js'

export function CreateOrganizationPage() {
  const navigate = useNavigate()
  const { data: session } = useSession()
  const createOrganization = useCreateOrganization()
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({ resolver: zodResolver(organizationSchema), defaultValues: { name: '', description: '' } })

  const onSubmit = ({ name, description }) =>
    createOrganization.mutate(
      { name, ...(description ? { description } : {}) },
      {
        onSuccess: ({ organization }) => navigate(`/app/${organization.id}`, { replace: true }),
        onError: (error) => applyServerErrors(error, setError),
      },
    )

  const isFirst = session?.memberships.length === 0
  const formError =
    createOrganization.error?.code !== 'VALIDATION_ERROR' ? createOrganization.error?.message : null

  return (
    <div className="mx-auto max-w-lg">
      <h1 className="text-2xl font-semibold tracking-tight">{isFirst ? 'Set up your organization' : 'Create an organization'}</h1>
      <p className="mt-1 text-sm text-slate-600">
        You will be its admin. You can invite your team right after.
      </p>

      <Card className="mt-6 p-6">
        <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-5">
          {formError && <Alert>{formError}</Alert>}
          <Field label="Organization name" error={errors.name?.message}>
            {(a11y) => <Input autoFocus placeholder="Acme Digital" {...a11y} {...register('name')} />}
          </Field>
          <Field label="Description (optional)" error={errors.description?.message}>
            {(a11y) => <Textarea rows={3} placeholder="What does your team do?" {...a11y} {...register('description')} />}
          </Field>
          <Button type="submit" className="w-full" loading={createOrganization.isPending}>
            Create organization
          </Button>
        </form>
      </Card>

      {isFirst && (
        <p className="mt-6 text-sm text-slate-600">
          Joining an existing team instead? Ask its admin for an invite link and open it while logged in.
        </p>
      )}
    </div>
  )
}
