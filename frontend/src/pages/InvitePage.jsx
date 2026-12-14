// /invite/:token: preview an invitation and accept it.
// Works logged in or out; the right next step depends on who is looking at it.
import { Building2 } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router'
import { Alert, Button, Card, Spinner } from '../components/ui.jsx'
import { useLogout, useSession } from '../features/auth/session.js'
import { useAcceptInvitation, useInvitationPreview } from '../features/team/team.js'
import { formatDateTime, roleLabel } from '../lib/format.js'

const UNUSABLE_MESSAGES = {
  INVITATION_USED: 'This invitation has already been used. If it was you, log in to open the organization.',
  INVITATION_REVOKED: 'This invitation was cancelled by an admin. Ask them for a new link.',
  INVITATION_EXPIRED: 'This invitation has expired (links are valid for 48 hours). Ask an admin for a new link.',
  INVITATION_NOT_FOUND: 'This invitation link is not valid. Check that you copied the whole link.',
}

const linkButton =
  'inline-flex h-10 w-full items-center justify-center rounded-lg px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600'

export function InvitePage() {
  const { token } = useParams()
  const navigate = useNavigate()
  const invitePath = `/invite/${token}`
  const preview = useInvitationPreview(token)
  const { data: session, isPending: sessionPending } = useSession()
  const accept = useAcceptInvitation(token)
  const logout = useLogout({ redirectTo: invitePath })

  if (preview.isPending || sessionPending) return <Spinner label="Loading invitation" />

  if (preview.isError) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Invitation unavailable</h1>
        <Alert className="mt-6">{UNUSABLE_MESSAGES[preview.error.code] ?? preview.error.message}</Alert>
        <Link to={session ? '/app' : '/login'} className="mt-6 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700">
          {session ? 'Go to your organizations' : 'Go to log in'}
        </Link>
      </>
    )
  }

  const invitation = preview.data
  const authQuery = new URLSearchParams({ next: invitePath, email: invitation.email }).toString()
  const emailMatches = session?.user.email === invitation.email

  const onAccept = () =>
    accept.mutate(undefined, {
      onSuccess: ({ organization }) => navigate(`/app/${organization.id}`, { replace: true }),
    })

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">You’re invited</h1>
      <Card className="mt-6 p-5">
        <div className="flex items-start gap-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-600">
            <Building2 aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm text-slate-600">
              {invitation.invitedByName} invited you to join
            </p>
            <p className="truncate text-lg font-semibold text-slate-900">{invitation.organization.name}</p>
            <p className="mt-1 text-sm text-slate-600">as an {roleLabel(invitation.role).toLowerCase()}</p>
          </div>
        </div>
        <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-t border-slate-100 pt-4 text-sm">
          <dt className="text-slate-500">Invited email</dt>
          <dd className="truncate font-medium text-slate-900">{invitation.email}</dd>
          <dt className="text-slate-500">Expires</dt>
          <dd className="text-slate-900">{formatDateTime(invitation.expiresAt)}</dd>
        </dl>
      </Card>

      <div className="mt-6 space-y-3">
        {accept.isError && (
          <Alert>
            {accept.error.code === 'ALREADY_MEMBER' ? (
              <>
                {accept.error.message}.{' '}
                <Link to="/app?switch=1" className="font-medium underline">
                  Open your organizations
                </Link>
              </>
            ) : (
              UNUSABLE_MESSAGES[accept.error.code] ?? accept.error.message
            )}
          </Alert>
        )}

        {!session && (
          <>
            <p className="text-sm text-slate-600">
              {invitation.accountExists
                ? 'Log in with the invited email to accept.'
                : 'Create an account with the invited email to accept.'}
            </p>
            {invitation.accountExists ? (
              <Link to={`/login?${authQuery}`} className={`${linkButton} bg-indigo-600 text-white hover:bg-indigo-700`}>
                Log in to accept
              </Link>
            ) : (
              <Link to={`/register?${authQuery}`} className={`${linkButton} bg-indigo-600 text-white hover:bg-indigo-700`}>
                Create account
              </Link>
            )}
          </>
        )}

        {session && emailMatches && (
          <Button className="w-full" loading={accept.isPending} onClick={onAccept}>
            Accept and join {invitation.organization.name}
          </Button>
        )}

        {session && !emailMatches && (
          <>
            <Alert tone="info" title="This invitation is for a different email">
              You are logged in as <strong>{session.user.email}</strong>, but the invitation was sent to{' '}
              <strong>{invitation.email}</strong>. Log out, then log in or register with the invited email.
            </Alert>
            <Button variant="secondary" className="w-full" loading={logout.isPending} onClick={() => logout.mutate()}>
              Log out and continue
            </Button>
          </>
        )}
      </div>
    </>
  )
}
