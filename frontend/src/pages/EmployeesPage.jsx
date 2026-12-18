// Admin-only: invite employees, see pending invitations, activate/deactivate members.
import { zodResolver } from '@hookform/resolvers/zod'
import { Check, Copy, UserPlus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { Alert, Avatar, Badge, Button, Card, Field, Input, Select, Spinner } from '../components/ui.jsx'
import { useCurrentOrganization } from '../features/organizations/organizations.js'
import {
  invitationSchema,
  inviteLink,
  useCreateInvitation,
  useMembers,
  usePendingInvitations,
  useRevokeInvitation,
  useSetMemberActive,
} from '../features/team/team.js'
import { applyServerErrors } from '../lib/forms.js'
import { formatDate, formatDateTime, roleLabel } from '../lib/format.js'

function MemberError({ error, organizationId, className }) {
  return (
    <Alert className={className}>
      {error.message.replace(/\.?$/, '.')}
      {error.code === 'PLAN_LIMIT_REACHED' && (
        <>
          {' '}
          <Link to={`/app/${organizationId}/billing`} className="font-medium underline">
            See plans
          </Link>
        </>
      )}
    </Alert>
  )
}

// ── Invite form + the one-time link ───────────────────────────────────────────

function CopyLinkField({ value }) {
  const [copied, setCopied] = useState(false)
  const inputRef = useRef(null)

  useEffect(() => {
    if (!copied) return undefined
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      // Clipboard blocked (e.g. insecure context): select the text so Ctrl+C works.
      inputRef.current?.select()
    }
  }

  return (
    <div className="mt-2 flex gap-2">
      <Input ref={inputRef} readOnly value={value} aria-label="Invite link" onFocus={(event) => event.target.select()} className="font-mono text-xs" />
      <Button variant="secondary" onClick={copy} className="shrink-0">
        {copied ? <Check aria-hidden="true" className="size-4 text-emerald-600" /> : <Copy aria-hidden="true" className="size-4" />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  )
}

function InviteCard({ organizationId }) {
  const createInvitation = useCreateInvitation(organizationId)
  const [created, setCreated] = useState(null) // { email, link, expiresAt }
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors },
  } = useForm({ resolver: zodResolver(invitationSchema), defaultValues: { email: '', role: 'EMPLOYEE' } })

  const onSubmit = (values) => {
    setCreated(null)
    createInvitation.mutate(values, {
      onSuccess: ({ invitation, token }) => {
        // The token is only in this response: build and show the link now.
        setCreated({ email: invitation.email, link: inviteLink(token), expiresAt: invitation.expiresAt })
        reset()
      },
      onError: (error) => {
        if (['ALREADY_MEMBER', 'MEMBER_DEACTIVATED'].includes(error.code)) {
          setError('email', { type: 'server', message: error.message })
        } else {
          applyServerErrors(error, setError)
        }
      },
    })
  }

  const error = createInvitation.error
  const formError = error && !['VALIDATION_ERROR', 'ALREADY_MEMBER', 'MEMBER_DEACTIVATED'].includes(error.code)

  return (
    <Card className="p-5">
      <div className="flex items-center gap-2">
        <UserPlus aria-hidden="true" className="size-5 text-indigo-600" />
        <h2 className="font-semibold text-slate-900">Invite someone</h2>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        Creates a single-use link valid for 48 hours. Send it to the person yourself, for example by chat or email.
      </p>

      <form noValidate onSubmit={handleSubmit(onSubmit)} className="mt-4 grid gap-4 sm:grid-cols-[1fr_10rem_auto] sm:items-start">
        <Field label="Email" error={errors.email?.message}>
          {(a11y) => <Input type="email" placeholder="colleague@company.com" {...a11y} {...register('email')} />}
        </Field>
        <Field label="Role" error={errors.role?.message}>
          {(a11y) => (
            <Select {...a11y} {...register('role')}>
              <option value="EMPLOYEE">Employee</option>
              <option value="ADMIN">Admin</option>
            </Select>
          )}
        </Field>
        <Button type="submit" loading={createInvitation.isPending} className="sm:mt-7">
          Create link
        </Button>
      </form>

      {formError && <MemberError error={error} organizationId={organizationId} className="mt-4" />}

      {created && (
        <Alert tone="success" title={`Invite link for ${created.email}`} className="mt-4">
          <p>Copy it now: for security it is shown only once. It expires {formatDateTime(created.expiresAt)}.</p>
          <CopyLinkField value={created.link} />
        </Alert>
      )}
    </Card>
  )
}

// ── Pending invitations ───────────────────────────────────────────────────────

function PendingInvitations({ organizationId }) {
  const { data: invitations, isPending, isError, error } = usePendingInvitations(organizationId)
  const revoke = useRevokeInvitation(organizationId)

  if (isPending) return <Spinner label="Loading invitations" />
  if (isError) return <Alert>{error.message}</Alert>
  if (invitations.length === 0) return null

  return (
    <Card>
      <div className="px-5 pt-5">
        <h2 className="font-semibold text-slate-900">Pending invitations</h2>
        {revoke.isError && <Alert className="mt-3">{revoke.error.message}</Alert>}
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-y border-slate-100 bg-slate-50 text-xs text-slate-500 uppercase">
            <tr>
              <th scope="col" className="px-5 py-2.5 font-medium">Email</th>
              <th scope="col" className="px-5 py-2.5 font-medium">Role</th>
              <th scope="col" className="px-5 py-2.5 font-medium">Invited by</th>
              <th scope="col" className="px-5 py-2.5 font-medium">Expires</th>
              <th scope="col" className="px-5 py-2.5"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {invitations.map((invitation) => (
              <tr key={invitation.id}>
                <td className="px-5 py-3 font-medium text-slate-900">{invitation.email}</td>
                <td className="px-5 py-3">
                  <Badge tone={invitation.role === 'ADMIN' ? 'indigo' : 'neutral'}>{roleLabel(invitation.role)}</Badge>
                </td>
                <td className="px-5 py-3 text-slate-600">{invitation.invitedBy.user.name}</td>
                <td className="px-5 py-3 whitespace-nowrap text-slate-600">{formatDateTime(invitation.expiresAt)}</td>
                <td className="px-5 py-3 text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={revoke.isPending && revoke.variables === invitation.id}
                    disabled={revoke.isPending}
                    onClick={() => revoke.mutate(invitation.id)}
                  >
                    Revoke
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

// ── Members ───────────────────────────────────────────────────────────────────

const FILTERS = [
  { value: 'all', label: 'All', match: () => true },
  { value: 'active', label: 'Active', match: (m) => m.isActive },
  { value: 'inactive', label: 'Deactivated', match: (m) => !m.isActive },
]

function MemberAction({ member, isSelf, mutation, confirming, setConfirming }) {
  const busy = mutation.isPending && mutation.variables?.memberId === member.id

  if (isSelf) return <span className="text-xs text-slate-400">You</span>

  if (!member.isActive) {
    return (
      <Button
        variant="secondary"
        size="sm"
        loading={busy}
        disabled={mutation.isPending}
        onClick={() => mutation.mutate({ memberId: member.id, isActive: true })}
      >
        Reactivate
      </Button>
    )
  }

  // Deactivation is a two-step action so a misclick doesn't lock someone out.
  if (confirming === member.id) {
    return (
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => setConfirming(null)} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant="danger"
          size="sm"
          loading={busy}
          onClick={() =>
            mutation.mutate({ memberId: member.id, isActive: false }, { onSettled: () => setConfirming(null) })
          }
        >
          Confirm
        </Button>
      </div>
    )
  }

  return (
    <Button variant="ghost" size="sm" disabled={mutation.isPending} onClick={() => setConfirming(member.id)}>
      Deactivate
    </Button>
  )
}

function MembersCard({ organizationId, currentMemberId }) {
  const { data: members, isPending, isError, error } = useMembers(organizationId)
  const setMemberActive = useSetMemberActive(organizationId)
  const [filter, setFilter] = useState('all')
  const [confirming, setConfirming] = useState(null)

  const counts = Object.fromEntries(FILTERS.map((f) => [f.value, members?.filter(f.match).length ?? 0]))
  const visible = members?.filter(FILTERS.find((f) => f.value === filter).match) ?? []

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5">
        <h2 className="font-semibold text-slate-900">Members</h2>
        <div role="group" aria-label="Filter members" className="flex rounded-lg bg-slate-100 p-0.5 text-sm">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => setFilter(f.value)}
              className={`rounded-md px-3 py-1 font-medium ${
                filter === f.value ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label} <span className="text-slate-400">{counts[f.value]}</span>
            </button>
          ))}
        </div>
      </div>

      {setMemberActive.isError && (
        <div className="px-5 pt-3">
          <MemberError error={setMemberActive.error} organizationId={organizationId} />
        </div>
      )}

      {isPending ? (
        <div className="p-5">
          <Spinner label="Loading members" />
        </div>
      ) : isError ? (
        <div className="p-5">
          <Alert>{error.message}</Alert>
        </div>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-y border-slate-100 bg-slate-50 text-xs text-slate-500 uppercase">
              <tr>
                <th scope="col" className="px-5 py-2.5 font-medium">Member</th>
                <th scope="col" className="px-5 py-2.5 font-medium">Role</th>
                <th scope="col" className="px-5 py-2.5 font-medium">Status</th>
                <th scope="col" className="px-5 py-2.5 font-medium">Joined</th>
                <th scope="col" className="px-5 py-2.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                    No members in this view.
                  </td>
                </tr>
              )}
              {visible.map((member) => (
                <tr key={member.id} className={member.isActive ? undefined : 'bg-slate-50/60'}>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={member.user.name} />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-900">{member.user.name}</p>
                        <p className="truncate text-slate-500">{member.user.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3">
                    <Badge tone={member.role === 'ADMIN' ? 'indigo' : 'neutral'}>{roleLabel(member.role)}</Badge>
                  </td>
                  <td className="px-5 py-3">
                    {member.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="red">Deactivated</Badge>}
                  </td>
                  <td className="px-5 py-3 whitespace-nowrap text-slate-600">{formatDate(member.joinedAt)}</td>
                  <td className="px-5 py-3 text-right whitespace-nowrap">
                    <MemberAction
                      member={member}
                      isSelf={member.id === currentMemberId}
                      mutation={setMemberActive}
                      confirming={confirming}
                      setConfirming={setConfirming}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

export function EmployeesPage() {
  const { organization, membership } = useCurrentOrganization()

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Employees</h1>
      <p className="mt-1 text-sm text-slate-600">
        Invite people to {organization.name} and control who can sign in. Deactivated members lose access immediately.
      </p>
      <div className="mt-8 space-y-6">
        <InviteCard organizationId={organization.id} />
        <PendingInvitations organizationId={organization.id} />
        <MembersCard organizationId={organization.id} currentMemberId={membership.memberId} />
      </div>
    </>
  )
}
