// Day 1 placeholder: proves the frontend runs, Tailwind works, and the Vite proxy
// reaches the backend health check. Replaced by the router and real pages on Day 3.
import { useCallback, useEffect, useState } from 'react'

// Pure data fetch: returns a result instead of touching React state.
async function loadHealth() {
  try {
    const response = await fetch('/api/v1/health')
    const body = await response.json()
    return { health: body.data, error: null }
  } catch {
    return { health: null, error: 'Could not reach the backend. Is it running on the proxied port?' }
  }
}

function StatusDot({ status }) {
  const color =
    status === 'up' ? 'bg-emerald-500' : status === 'down' ? 'bg-red-500' : 'bg-slate-300'
  return <span aria-hidden="true" className={`inline-block size-2.5 rounded-full ${color}`} />
}

function CheckRow({ label, check }) {
  return (
    <div className="flex items-center justify-between py-3">
      <div className="flex items-center gap-2.5">
        <StatusDot status={check?.status} />
        <span className="font-medium">{label}</span>
      </div>
      <span className="text-sm text-slate-500">
        {check ? `${check.status} · ${check.latencyMs} ms` : '...'}
      </span>
    </div>
  )
}

export default function App() {
  const [health, setHealth] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)

  const applyResult = useCallback((result) => {
    setHealth(result.health)
    setError(result.error)
    setLoading(false)
  }, [])

  // Initial check on mount. State is only set in the promise callback, and the
  // `cancelled` flag ignores a response that arrives after the component unmounted.
  useEffect(() => {
    let cancelled = false
    loadHealth().then((result) => {
      if (!cancelled) applyResult(result)
    })
    return () => {
      cancelled = true
    }
  }, [applyResult])

  const checkHealth = async () => {
    setLoading(true)
    applyResult(await loadHealth())
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-semibold tracking-wide text-indigo-600">NexusCRM</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">System status</h1>
      <p className="mt-2 text-slate-600">
        Development check of the API, PostgreSQL and Redis connections.
      </p>

      <section
        aria-live="polite"
        className="mt-8 rounded-xl border border-slate-200 bg-white px-5 shadow-sm"
      >
        <div className="flex items-center justify-between border-b border-slate-100 py-3">
          <span className="font-medium">API</span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              error
                ? 'bg-red-50 text-red-700'
                : health?.status === 'ok'
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-700'
            }`}
          >
            {loading ? 'checking' : error ? 'unreachable' : health?.status}
          </span>
        </div>
        <div className="divide-y divide-slate-100">
          <CheckRow label="PostgreSQL" check={health?.checks.database} />
          <CheckRow label="Redis" check={health?.checks.redis} />
        </div>
      </section>

      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}

      <button
        type="button"
        onClick={checkHealth}
        disabled={loading}
        className="mt-6 self-start rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60"
      >
        {loading ? 'Checking...' : 'Check again'}
      </button>
    </main>
  )
}
