// Latest changes to customers, leads, deals and tasks the viewer can open (decided by the API).
import { Link } from 'react-router'
import { Avatar, Card } from '../../components/ui.jsx'
import { formatDateTime } from '../../lib/format.js'
import { activityPath, describeActivity } from './analytics.js'

export function RecentActivity({ organizationId, items }) {
  return (
    <Card className="p-5">
      <h2 className="font-semibold text-slate-900">Recent activity</h2>
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">Nothing yet. Changes to customers, leads, deals and tasks show up here.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {items.map((item) => {
            const path = activityPath(organizationId, item)
            const actor = item.actorName ?? 'NexusCRM'
            return (
              <li key={item.id} className="flex items-start gap-3 py-2.5">
                <Avatar name={actor} />
                <div className="min-w-0 text-sm">
                  <p className="text-slate-700">
                    <span className="font-medium text-slate-900">{actor}</span> {describeActivity(item)}
                    {path && (
                      <>
                        {' · '}
                        <Link to={path} className="font-medium text-indigo-600 hover:text-indigo-700">
                          Open
                        </Link>
                      </>
                    )}
                  </p>
                  <p className="text-xs text-slate-500">{formatDateTime(item.createdAt)}</p>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
