import { useSearchParams } from 'react-router'

// Keeps list filters and the page number in the URL (?status=NEW&page=2), so a filtered list
// survives a reload, works with the back button and can be shared as a link.
export function useListParams(filterNames) {
  const [searchParams, setSearchParams] = useSearchParams()

  const filters = Object.fromEntries(filterNames.map((name) => [name, searchParams.get(name) || undefined]))
  const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '', 10) || 1)

  const update = (name, value, options) =>
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (value) next.set(name, value)
      else next.delete(name)
      // A different filter means a different result list: start again at page 1.
      if (name !== 'page') next.delete('page')
      return next
    }, options)

  return {
    params: { ...filters, page },
    hasFilters: Object.values(filters).some(Boolean),
    setFilter: (name, value) => update(name, value, { replace: true }),
    setPage: (value) => update('page', value > 1 ? String(value) : ''),
    clear: () => setSearchParams({}, { replace: true }),
  }
}
