// Pro charts on the dashboard. Loaded lazily (React.lazy in DashboardPage), so Recharts is
// downloaded only by people who see them. Every chart has a table view; colour never carries
// meaning on its own (one measure per chart, values in tooltips and tables).
import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Card } from '../../components/ui.jsx'
import { formatMoney } from '../../lib/money.js'
import {
  formatMonthLong,
  formatMoneyCompact,
  formatPercent,
  toMonthRows,
  toSourceRows,
  toStageRows,
} from './analytics.js'

const SERIES = '#4f46e5' // indigo-600, the app's accent: one measure per chart
const GRID = '#e7e7e7'
const INK_SECONDARY = '#64748b' // slate-500, axis ticks
const AXIS_TICK = { fill: INK_SECONDARY, fontSize: 12 }
const HOVER = { fill: '#eef2ff' } // indigo-50 band behind the hovered bar

function ChartCard({ title, subtitle, table, children, className = '' }) {
  const [showTable, setShowTable] = useState(false)
  return (
    <Card className={`p-5 ${className}`}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-semibold text-slate-900">{title}</h3>
          {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={() => setShowTable((value) => !value)}
          aria-label={`Show ${title.toLowerCase()} as a ${showTable ? 'chart' : 'table'}`}
          className="shrink-0 rounded-md px-2 py-1 text-sm font-medium text-indigo-600 hover:bg-indigo-50 hover:text-indigo-700"
        >
          {showTable ? 'Chart' : 'Table'}
        </button>
      </div>
      <div className="mt-4">{showTable ? table : children}</div>
    </Card>
  )
}

function DataTable({ columns, rows, rowKey }) {
  return (
    <div className="max-h-64 overflow-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-white text-left text-slate-500">
          <tr>
            {columns.map((column) => (
              <th key={column.label} scope="col" className={`py-1.5 font-medium ${column.numeric ? 'text-right' : ''}`}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row[rowKey]}>
              {columns.map((column) => (
                <td key={column.label} className={`py-1.5 text-slate-700 ${column.numeric ? 'text-right tabular-nums' : ''}`}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TooltipBox({ active, payload, render }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-md">{render(payload[0].payload)}</div>
  )
}

function StatTile({ label, value, detail }) {
  return (
    <Card className="p-5">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">{value}</p>
      {detail && <p className="mt-1 text-sm text-slate-500">{detail}</p>}
    </Card>
  )
}

function WonByMonth({ months }) {
  const rows = toMonthRows(months)
  const empty = rows.every((row) => row.won === 0)
  return (
    <ChartCard
      title="Won deal value per month"
      subtitle="Last 12 months, by the date a deal was won"
      className="lg:col-span-2"
      table={
        <DataTable
          rowKey="month"
          rows={rows}
          columns={[
            { label: 'Month', render: (row) => formatMonthLong(row.month) },
            { label: 'Deals won', numeric: true, render: (row) => row.won },
            { label: 'Value', numeric: true, render: (row) => formatMoney(row.value) },
          ]}
        />
      }
    >
      {empty && <p className="mb-2 text-sm text-slate-500">No deals won in the last 12 months yet.</p>}
      <div className="h-64" role="img" aria-label="Column chart of won deal value per month; use the Table button for the figures">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: '#c2c2c2' }} interval="preserveStartEnd" />
            <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={64} tickFormatter={formatMoneyCompact} allowDecimals={false} />
            <Tooltip
              cursor={HOVER}
              content={
                <TooltipBox
                  render={(row) => (
                    <>
                      <p className="font-medium text-slate-900">{formatMonthLong(row.month)}</p>
                      <p className="text-slate-600">
                        {formatMoney(row.value)} · {row.won} {row.won === 1 ? 'deal' : 'deals'}
                      </p>
                    </>
                  )}
                />
              }
            />
            <Bar dataKey="amount" fill={SERIES} maxBarSize={24} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  )
}

// Horizontal bars: one category per row, the number at the tip of each bar.
function HorizontalBars({ rows, dataKey, ariaLabel, tooltip }) {
  return (
    <div style={{ height: rows.length * 36 + 8 }} role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 40, bottom: 0, left: 0 }}>
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis type="category" dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: '#c2c2c2' }} width={96} />
          <Tooltip cursor={HOVER} content={<TooltipBox render={tooltip} />} />
          <Bar dataKey={dataKey} fill={SERIES} barSize={20} radius={[0, 4, 4, 0]}>
            <LabelList dataKey={dataKey} position="right" fill="#334155" fontSize={12} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function DealsByStage({ stages }) {
  const rows = toStageRows(stages)
  return (
    <ChartCard
      title="Deals by stage"
      subtitle="Number of deals in each stage"
      table={
        <DataTable
          rowKey="stage"
          rows={rows}
          columns={[
            { label: 'Stage', render: (row) => row.label },
            { label: 'Deals', numeric: true, render: (row) => row.count },
            { label: 'Value', numeric: true, render: (row) => formatMoney(row.value) },
          ]}
        />
      }
    >
      <HorizontalBars
        rows={rows}
        dataKey="count"
        ariaLabel="Bar chart of deals per stage; use the Table button for the figures"
        tooltip={(row) => (
          <>
            <p className="font-medium text-slate-900">{row.label}</p>
            <p className="text-slate-600">
              {row.count} {row.count === 1 ? 'deal' : 'deals'} · {formatMoney(row.value)}
            </p>
          </>
        )}
      />
    </ChartCard>
  )
}

function LeadSources({ sources }) {
  const rows = toSourceRows(sources)
  return (
    <ChartCard
      title="Lead sources"
      subtitle="Leads per source; conversion in the tooltip and table"
      table={
        <DataTable
          rowKey="source"
          rows={rows}
          columns={[
            { label: 'Source', render: (row) => row.label },
            { label: 'Leads', numeric: true, render: (row) => row.total },
            { label: 'Converted', numeric: true, render: (row) => row.converted },
            { label: 'Rate', numeric: true, render: (row) => formatPercent(row.conversionRate) },
          ]}
        />
      }
    >
      <HorizontalBars
        rows={rows}
        dataKey="total"
        ariaLabel="Bar chart of leads per source; use the Table button for the figures"
        tooltip={(row) => (
          <>
            <p className="font-medium text-slate-900">{row.label}</p>
            <p className="text-slate-600">
              {row.total} {row.total === 1 ? 'lead' : 'leads'} · {row.converted} converted ({formatPercent(row.conversionRate)})
            </p>
          </>
        )}
      />
    </ChartCard>
  )
}

export default function SalesAnalytics({ sales, isAdmin }) {
  const { leadConversion: leads, pipeline } = sales
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile
          label={isAdmin ? 'Lead conversion rate' : 'Your lead conversion rate'}
          value={formatPercent(leads.conversionRate)}
          detail={`${leads.converted} of ${leads.total} leads became customers`}
        />
        <StatTile
          label="Won vs. lost leads"
          value={formatPercent(leads.closedConversionRate)}
          detail={`${leads.converted} converted, ${leads.lost} lost`}
        />
        <StatTile
          label={isAdmin ? 'Pipeline value' : 'Your pipeline value'}
          value={formatMoney(pipeline.value)}
          detail={`${pipeline.openDeals} open ${pipeline.openDeals === 1 ? 'deal' : 'deals'}, not weighted`}
        />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <WonByMonth months={sales.wonByMonth} />
        <DealsByStage stages={sales.dealsByStage} />
        <LeadSources sources={sales.leadSources} />
      </div>
    </>
  )
}
