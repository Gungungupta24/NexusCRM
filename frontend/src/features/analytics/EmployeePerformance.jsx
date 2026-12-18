// Admin-only, Pro: one row per active member. A table, because each person has several
// measures that are compared across rows.
import { Badge, Card } from '../../components/ui.jsx'
import { formatMoney } from '../../lib/money.js'
import { formatPercent } from './analytics.js'

const COLUMNS = [
  { label: 'Active leads', render: (row) => row.leads.active },
  { label: 'Converted', render: (row) => `${row.leads.converted} (${formatPercent(row.leads.conversionRate)})` },
  { label: 'Deals won', render: (row) => row.deals.won },
  { label: 'Won value', render: (row) => formatMoney(row.deals.wonValue) },
  { label: 'Win rate', render: (row) => formatPercent(row.deals.winRate) },
  { label: 'Open pipeline', render: (row) => formatMoney(row.deals.openValue) },
  { label: 'Open tasks', render: (row) => row.tasks.open },
  { label: 'Overdue', render: (row) => (row.tasks.overdue > 0 ? <Badge tone="red">{row.tasks.overdue}</Badge> : 0) },
]

export function EmployeePerformance({ employees }) {
  return (
    <Card className="overflow-hidden">
      <div className="p-5 pb-3">
        <h3 className="font-semibold text-slate-900">Employee performance</h3>
        <p className="mt-0.5 text-sm text-slate-500">
          Active members, all time. Conversion = converted ÷ all leads assigned; win rate = won ÷ (won + lost) deals.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th scope="col" className="px-5 py-2 font-medium">Member</th>
              {COLUMNS.map((column) => (
                <th key={column.label} scope="col" className="px-3 py-2 text-right font-medium">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {employees.map((row) => (
              <tr key={row.memberId}>
                <th scope="row" className="px-5 py-2.5 text-left font-medium text-slate-900">
                  {row.name}
                  {row.role === 'ADMIN' && <span className="ml-2 text-xs font-normal text-slate-500">Admin</span>}
                </th>
                {COLUMNS.map((column) => (
                  <td key={column.label} className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
