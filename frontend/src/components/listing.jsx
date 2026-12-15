// Building blocks shared by the list and detail pages.
import { ArrowLeft, ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { Alert, Button, Card, Input, Select } from './ui.jsx'

const SEARCH_DELAY_MS = 300

// Waits until the user pauses typing, so we don't send one request per keystroke.
export function SearchInput({ value = '', onChange, label }) {
  const inputRef = useRef(null)
  const timerRef = useRef(null)

  // Follow changes from outside ("Clear filters", back button), but never while typing.
  useEffect(() => {
    const input = inputRef.current
    if (document.activeElement !== input) input.value = value
  }, [value])

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const handleChange = (event) => {
    const next = event.target.value.trim()
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => onChange(next), SEARCH_DELAY_MS)
  }

  return (
    <div className="relative min-w-56 flex-1">
      <Search aria-hidden="true" className="pointer-events-none absolute top-3 left-3 size-4 text-slate-400" />
      <Input ref={inputRef} type="search" maxLength={100} aria-label={label} placeholder={label} defaultValue={value} onChange={handleChange} className="pl-9" />
    </div>
  )
}

// options: { VALUE: { label } }
export function FilterSelect({ label, allLabel, value = '', options, onChange }) {
  return (
    <Select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className="max-sm:w-[calc(50%-0.375rem)] sm:w-auto">
      <option value="">{allLabel}</option>
      {Object.entries(options).map(([key, option]) => (
        <option key={key} value={key}>
          {option.label}
        </option>
      ))}
    </Select>
  )
}

function SkeletonRows({ columns }) {
  return Array.from({ length: 5 }, (_, row) => (
    <tr key={row} aria-hidden="true">
      {Array.from({ length: columns }, (_, column) => (
        <td key={column} className="px-5 py-4">
          <div className="h-4 w-3/4 animate-pulse rounded bg-slate-100" />
        </td>
      ))}
    </tr>
  ))
}

/**
 * One paginated list: loading skeleton, error, empty state, rows and pager.
 * `query` is the TanStack result of an apiList() call; `rows` are its records.
 */
export function ListCard({ query, rows, headers, renderRow, empty, setPage }) {
  if (query.isError) {
    return (
      <Alert title="We couldn't load this list">
        <p>{query.error.message}</p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => query.refetch()}>
          Try again
        </Button>
      </Alert>
    )
  }

  const meta = query.data?.meta
  if (meta && rows.length === 0) {
    return (
      <Card className="px-6 py-12 text-center">
        {meta.total > 0 ? (
          // E.g. the last record of the last page was archived.
          <Button variant="secondary" onClick={() => setPage(1)}>
            Back to the first page
          </Button>
        ) : (
          empty
        )}
      </Card>
    )
  }

  return (
    <Card>
      <div aria-busy={query.isFetching} className={`overflow-x-auto rounded-t-xl transition-opacity ${query.isPlaceholderData ? 'opacity-60' : ''}`}>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-100 bg-slate-50 text-xs text-slate-500 uppercase">
            <tr>
              {headers.map((header) => (
                <th key={header} scope="col" className="px-5 py-2.5 font-medium whitespace-nowrap">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {query.isPending ? <SkeletonRows columns={headers.length} /> : rows.map(renderRow)}
          </tbody>
        </table>
      </div>
      {meta && <Pagination meta={meta} onPageChange={setPage} />}
    </Card>
  )
}

export function Pagination({ meta, onPageChange }) {
  const { page, pageSize, total, totalPages } = meta
  const first = (page - 1) * pageSize + 1
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-sm text-slate-600">
      <p>
        {first}–{Math.min(page * pageSize, total)} of {total}
      </p>
      {totalPages > 1 && (
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
            <ChevronLeft aria-hidden="true" className="size-4" />
            Previous
          </Button>
          <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>
            Next
            <ChevronRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
      )}
    </nav>
  )
}

export function BackLink({ to, children }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900">
      <ArrowLeft aria-hidden="true" className="size-4" />
      {children}
    </Link>
  )
}

// items: [[label, value]]; missing values are shown as a dash.
export function DetailList({ items }) {
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-sm text-slate-500">{label}</dt>
          <dd className="mt-0.5 text-sm break-words whitespace-pre-line text-slate-900">{value || '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

export function DetailLoading() {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse space-y-6">
      <div className="h-8 w-64 rounded bg-slate-200" />
      <div className="h-56 rounded-xl bg-slate-100" />
    </div>
  )
}
