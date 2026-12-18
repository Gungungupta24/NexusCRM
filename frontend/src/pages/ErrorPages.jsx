import { isRouteErrorResponse, Link, useRouteError } from 'react-router'

function Message({ title, text, reload = false }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
      <p className="text-sm font-semibold text-indigo-600">NexusCRM</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-slate-600">{text}</p>
      <div className="mt-6 flex items-center gap-4">
        {reload && (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex h-10 items-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-700"
          >
            Reload
          </button>
        )}
        <Link to="/" className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
          Back to home
        </Link>
      </div>
    </main>
  )
}

export function NotFoundPage() {
  return <Message title="Page not found" text="The page you are looking for does not exist." />
}

// A page's code couldn't be downloaded: offline, or a new version was deployed and the old
// files are gone. Browsers word it differently.
const isChunkLoadError = (error) =>
  /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(error?.message ?? '')

// Shown when a page fails to load or throws while rendering (a bug), instead of a blank screen.
export function RouteErrorPage() {
  const error = useRouteError()
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />
  if (isChunkLoadError(error)) {
    return (
      <Message
        reload
        title="This page couldn't be loaded"
        text="Check your connection. If NexusCRM was just updated, reloading gets the new version."
      />
    )
  }
  console.error(error)
  return <Message reload title="Something went wrong" text="An unexpected error occurred. Reload the page and try again." />
}
