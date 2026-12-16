// The bell in the top bar: number of unread notifications and a panel with the latest ones.
import { Bell } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { Alert, Button, Spinner } from '../../components/ui.jsx'
import { formatDateTime } from '../../lib/format.js'
import { useDismiss } from '../../lib/useDismiss.js'
import { notificationPath, useMarkRead, useNotifications } from './notifications.js'

const STEP = 10
const MAX = 100 // the API's page size limit

const itemClass = 'flex w-full gap-3 px-4 py-3 text-left text-sm hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none'

function NotificationItem({ organizationId, notification, onRead, onClose }) {
  const { title, message, isRead, createdAt } = notification
  const path = notificationPath(organizationId, notification)
  const content = (
    <>
      <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${isRead ? '' : 'bg-indigo-600'}`} />
      <span className="min-w-0">
        <span className={`block text-slate-900 ${isRead ? '' : 'font-semibold'}`}>
          {title}
          {!isRead && <span className="sr-only"> (unread)</span>}
        </span>
        <span className="block break-words text-slate-600">{message}</span>
        <span className="mt-0.5 block text-xs text-slate-500">{formatDateTime(createdAt)}</span>
      </span>
    </>
  )
  if (!path) {
    return (
      <button type="button" onClick={onRead} className={itemClass}>
        {content}
      </button>
    )
  }
  return (
    <Link
      to={path}
      onClick={() => {
        onRead()
        onClose()
      }}
      className={itemClass}
    >
      {content}
    </Link>
  )
}

export function NotificationPanel({ organizationId }) {
  const [open, setOpen] = useState(false)
  const [limit, setLimit] = useState(STEP)
  const { data, isPending, isError, error, isPlaceholderData } = useNotifications(organizationId, limit)
  const markRead = useMarkRead(organizationId)
  const close = () => setOpen(false)
  const containerRef = useDismiss(open, close)
  const unread = data?.unreadCount ?? 0
  const read = (id) => markRead.mutate(id, { onError: (markError) => toast.error(markError.message) })

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        onClick={() => setOpen((value) => !value)}
        className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-indigo-600"
      >
        <Bell aria-hidden="true" className="size-5" />
        {unread > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-red-600 px-1 text-[0.6875rem] font-semibold text-white"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        // On a phone the panel uses the width of the screen, below the top bar.
        <section
          aria-label="Notifications"
          className="z-30 rounded-xl border border-slate-200 bg-white shadow-lg max-sm:fixed max-sm:inset-x-3 max-sm:top-16 sm:absolute sm:right-0 sm:mt-2 sm:w-96"
        >
          <div className="flex h-13 items-center justify-between gap-3 border-b border-slate-100 px-4">
            <h2 className="font-semibold">Notifications</h2>
            {unread > 0 && (
              <Button variant="ghost" size="sm" loading={markRead.isPending} onClick={() => read()}>
                Mark all as read
              </Button>
            )}
          </div>
          <div className="max-h-[min(28rem,70vh)] overflow-y-auto">
            {isPending ? (
              <Spinner label="Loading notifications" className="p-4" />
            ) : isError && !data ? (
              <Alert className="m-4">{error.message}</Alert>
            ) : data.notifications.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">Nothing new. Assignments and reminders appear here.</p>
            ) : (
              <>
                <ul className="divide-y divide-slate-100">
                  {data.notifications.map((notification) => (
                    <li key={notification.id}>
                      <NotificationItem
                        organizationId={organizationId}
                        notification={notification}
                        onRead={() => !notification.isRead && read(notification.id)}
                        onClose={close}
                      />
                    </li>
                  ))}
                </ul>
                {data.meta.total > data.notifications.length && limit < MAX && (
                  <div className="border-t border-slate-100 p-2 text-center">
                    <Button variant="ghost" size="sm" loading={isPlaceholderData} onClick={() => setLimit((value) => value + STEP)}>
                      Show older
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
